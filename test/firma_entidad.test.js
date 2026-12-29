// Quién emitió la firma: solo entidades acreditadas en Ecuador, y con su propia llave.
// Correr con: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const forge = require('node-forge');
const { validarP12 } = require('../services/signer');

const RUC = '1790012345001';
const PEM = fs.readFileSync(path.join(__dirname, '../certs/entidades-ecuador.pem'), 'utf8')
    .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);

// Las llaves salen de Node (forge tarda segundos en generar cada una)
function llaves() {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privada = forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }));
    return { privada, publica: forge.pki.setRsaPublicKey(privada.n, privada.e) };
}

function certificado({ nombre, ruc, ca = false, par = llaves(), emisor }) {
    const cert = forge.pki.createCertificate();
    cert.publicKey = par.publica;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date('2026-01-01');
    cert.validity.notAfter = new Date('2040-01-01');
    const sujeto = [{ name: 'commonName', value: nombre }];
    if (ruc) sujeto.push({ name: 'serialNumber', value: ruc });
    cert.setSubject(sujeto);
    cert.setIssuer(emisor ? emisor.cert.subject.attributes : sujeto);
    cert.setExtensions([
        { name: 'basicConstraints', cA: ca },
        ca ? { name: 'keyUsage', keyCertSign: true } : { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    ]);
    cert.sign(emisor ? emisor.par.privada : par.privada, forge.md.sha256.create());
    return { cert, par };
}

const p12 = (llave, ...certs) => Buffer.from(forge.asn1.toDer(
    forge.pkcs12.toPkcs12Asn1(llave.par.privada, certs.map(c => c.cert), 'x', { algorithm: 'aes256' }),
).getBytes(), 'binary');
const x509 = c => new crypto.X509Certificate(forge.pki.certificateToPem(c.cert));

const entidad = certificado({ nombre: 'Entidad de prueba', ca: true });
const buena = certificado({ nombre: 'Empresa', ruc: RUC, emisor: entidad });
const validar = (archivo, ruc = RUC) => validarP12(archivo, 'x', ruc, [x509(entidad)]);

test('acepta la firma emitida por una entidad de la lista', () => {
    const r = validar(p12(buena, buena));
    assert.equal(r.ok, true, r.mensaje);
    assert.equal(r.datos.ruc, RUC);
    assert.equal(r.datos.vence.toISOString().slice(0, 10), '2040-01-01');
});

test('sigue rechazando el RUC de otro y la contraseña incorrecta', () => {
    assert.match(validar(p12(buena, buena), '0990012345001').mensaje, /no coincide/);
    assert.match(validarP12(p12(buena, buena), 'otra', RUC, [x509(entidad)]).mensaje, /contraseña incorrecta/);
});

test('rechaza una firma hecha por uno mismo', () => {
    const falsa = certificado({ nombre: 'Falsa', ruc: RUC });
    assert.match(validar(p12(falsa, falsa)).mensaje, /entidad autorizada/);
    assert.match(validarP12(p12(falsa, falsa), 'x', RUC).mensaje, /entidad autorizada/);   // con la lista real
});

test('rechaza a quien copia el nombre de una entidad real', () => {
    const imitada = certificado({ nombre: 'Entidad de prueba', ca: true });
    const falsa = certificado({ nombre: 'Falsa', ruc: RUC, emisor: imitada });
    assert.match(validar(p12(falsa, falsa)).mensaje, /entidad autorizada/);
    assert.match(validar(p12(falsa, falsa, imitada)).mensaje, /entidad autorizada/);
});

test('rechaza el certificado público de otra empresa con otra llave', () => {
    const atacante = { par: llaves() };
    assert.match(validar(p12(atacante, buena)).mensaje, /llave/);
});

test('acepta una autoridad nueva de la entidad que viene en el .p12', () => {
    const nueva = certificado({ nombre: 'Autoridad nueva', ca: true, emisor: entidad });
    const firma = certificado({ nombre: 'Empresa', ruc: RUC, emisor: nueva });
    assert.equal(validar(p12(firma, firma, nueva)).ok, true);
    assert.match(validar(p12(firma, firma)).mensaje, /entidad autorizada/);   // sin ella no se puede comprobar
});

test('una firma normal no sirve para emitir otras', () => {
    const falsa = certificado({ nombre: 'Falsa', ruc: RUC, emisor: buena });
    assert.match(validar(p12(falsa, falsa, buena)).mensaje, /entidad autorizada/);
});

test('la lista real: todas son autoridades, sin repetidas y sin personas', () => {
    const lista = PEM.map(p => new crypto.X509Certificate(p));
    assert.equal(lista.length, 63);
    assert.equal(new Set(lista.map(c => c.fingerprint256)).size, lista.length);
    for (const c of lista) assert.equal(c.ca, true, c.subject);
});
