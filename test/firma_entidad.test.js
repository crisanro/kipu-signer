// Quién emitió la firma: solo entidades acreditadas en Ecuador, y con su propia llave.
// Correr con: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const forge = require('node-forge');
const pbkdf2DeForge = forge.pkcs5.pbkdf2;   // antes de que signer.js lo cambie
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

test('abre la firma cuando la contraseña lleva ñ o tildes', () => {
    const crear = (clave, algorithm) => Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(
        buena.par.privada, [buena.cert], clave, { algorithm })).getBytes(), 'binary');
    const enUtf8 = clave => {   // como OpenSSL y Java
        const pbkdf2 = forge.pkcs5.pbkdf2;
        forge.pkcs5.pbkdf2 = (c, ...resto) => pbkdf2(forge.util.encodeUtf8(c), ...resto);
        try { return crear(clave, 'aes256'); } finally { forge.pkcs5.pbkdf2 = pbkdf2; }
    };
    const entidades = [x509(entidad)];
    for (const clave of ['contraseña', 'Camión2026', 'a€b']) {
        for (const archivo of [enUtf8(clave), crear(clave, 'aes256'), crear(clave, '3des')]) {
            assert.equal(validarP12(archivo, clave, RUC, entidades).ok, true, clave);
            assert.match(validarP12(archivo, clave + 'ñ', RUC, entidades).mensaje, /contraseña incorrecta/);
        }
    }
});

// ── Archivos hechos para ocupar el firmador ──────────────────────────────────
test('acepta las firmas creadas con Java 8 u 11 (50.000 repeticiones)', () => {
    for (const algorithm of ['3des', 'aes256']) {
        const archivo = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(
            buena.par.privada, [buena.cert], 'x', { algorithm, count: 50000 })).getBytes(), 'binary');
        assert.equal(validar(archivo).ok, true, algorithm);
    }
});

test('la derivación nativa da la misma llave que la de forge', () => {
    for (const hash of ['sha1', 'sha256', 'sha384', 'sha512']) {
        for (const clave of ['', 'Clave#2026', 'contraseña']) {
            const args = [clave, 'sal\xff\x00', 50, 32];
            assert.equal(forge.pkcs5.pbkdf2(...args, forge.md[hash].create()),
                pbkdf2DeForge(...args, forge.md[hash].create()), `${hash} ${clave}`);
        }
    }
});

test('un archivo lleno de certificados no obliga a comprobarlos todos', () => {
    let comprobaciones = 0;
    const contada = { ca: true, get publicKey() { comprobaciones++; return x509(entidad).publicKey; } };
    const falsa = certificado({ nombre: 'Falsa', ruc: RUC, emisor: certificado({ nombre: 'Otra', ca: true }) });
    const par = llaves();
    const relleno = Array.from({ length: 60 }, () => certificado({ nombre: 'Otra', ca: true, par }));
    assert.match(validarP12(p12(falsa, falsa, ...relleno), 'x', RUC, [contada]).mensaje, /entidad autorizada/);
    assert.ok(comprobaciones <= 6, `${comprobaciones} comprobaciones`);
});

test('el tope sigue frenando un archivo con demasiadas repeticiones', () => {
    const der = forge.asn1.fromDer(p12(buena, buena).toString('binary'));
    const sha512 = forge.asn1.oidToDer(forge.pki.oids.sha512).getBytes();
    for (const [repeticiones, hash] of [[600000, null], [130000, sha512]]) {
        const mac = der.value[2];
        mac.value[2].value = forge.asn1.integerToDer(repeticiones).getBytes();
        if (hash) mac.value[0].value[0].value[0].value = hash;
        const archivo = Buffer.from(forge.asn1.toDer(der).getBytes(), 'binary');
        assert.match(validar(archivo).mensaje, /fuera de lo normal/, String(repeticiones));
    }
});

test('la lista real: todas son autoridades, sin repetidas y sin personas', () => {
    const lista = PEM.map(p => new crypto.X509Certificate(p));
    assert.equal(lista.length, 63);
    assert.equal(new Set(lista.map(c => c.fingerprint256)).size, lista.length);
    for (const c of lista) assert.equal(c.ca, true, c.subject);
});
