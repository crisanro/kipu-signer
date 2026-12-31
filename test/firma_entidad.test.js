// Quién emitió la firma: solo entidades acreditadas en Ecuador, y con su propia llave.
// Correr con: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const forge = require('node-forge');
const pbkdf2DeForge = forge.pkcs5.pbkdf2;   // antes de que signer.js lo cambie
const { SignedXml } = require('xml-crypto');
const { validarP12, leerP12, signInvoiceXmlCustom } = require('../services/signer');

const RUC = '1790012345001';
const PEM = fs.readFileSync(path.join(__dirname, '../certs/entidades-ecuador.pem'), 'utf8')
    .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);

// Las llaves salen de Node (forge tarda segundos en generar cada una)
function llaves() {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privada = forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }));
    return { privada, publica: forge.pki.setRsaPublicKey(privada.n, privada.e) };
}

function certificado({ nombre, ruc, ca = false, par = llaves(), emisor, sujeto: extra = [], extensiones = [] }) {
    const cert = forge.pki.createCertificate();
    cert.publicKey = par.publica;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date('2026-01-01');
    cert.validity.notAfter = new Date('2040-01-01');
    const sujeto = [{ name: 'commonName', value: nombre }];
    if (ruc) sujeto.push({ name: 'serialNumber', value: ruc });
    sujeto.push(...extra);
    cert.setSubject(sujeto);
    cert.setIssuer(emisor ? emisor.cert.subject.attributes : sujeto);
    cert.setExtensions([
        { name: 'basicConstraints', cA: ca },
        ca ? { name: 'keyUsage', keyCertSign: true } : { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
        ...extensiones,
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
    assert.equal(r.datos.entidad, 'Entidad de prueba');
});

test('sigue rechazando el RUC de otro y la contraseña incorrecta', () => {
    assert.match(validar(p12(buena, buena), '0990012345001').mensaje, /no coincide/);
    assert.match(validarP12(p12(buena, buena), 'otra', RUC, [x509(entidad)]).mensaje, /^Contraseña incorrecta/);
});

test('la llave que va en el XML es la del certificado y verifica la firma', () => {
    const xml = signInvoiceXmlCustom('<factura id="comprobante" version="1.1.0"><a>1</a></factura>', leerP12(p12(buena, buena), 'x'));
    const dato = campo => xml.match(new RegExp(`<${campo}>([^<]+)</${campo}>`))[1];
    assert.equal(dato('Exponent'), 'AQAB');   // 65537
    const deXml = crypto.createPublicKey({ format: 'jwk', key: {
        kty: 'RSA', n: Buffer.from(dato('Modulus'), 'base64').toString('base64url'),
        e: Buffer.from(dato('Exponent'), 'base64').toString('base64url'),
    } });
    assert.ok(deXml.equals(x509(buena).publicKey));

    const firma = new SignedXml();
    firma.keyInfoProvider = { getKey: () => deXml.export({ type: 'spki', format: 'pem' }), getKeyInfo: () => '' };
    firma.loadSignature(xml.match(/<Signature[\s\S]+<\/Signature>/)[0]);
    assert.ok(firma.checkSignature(xml), String(firma.validationErrors));
});

// ── Dónde va el RUC ──────────────────────────────────────────────────────────
const cedula = { name: 'serialNumber', value: 'IDCEC-1790012345' };

test('lee el RUC del formato nuevo de ARCOTEL (campo 2.5.4.97)', () => {
    for (const prefijo of ['VATEC-', 'TINEC-']) {
        const firma = certificado({ nombre: 'Persona', emisor: entidad,
            sujeto: [cedula, { type: '2.5.4.97', value: prefijo + RUC }] });
        assert.equal(validar(p12(firma, firma)).datos?.ruc, RUC, prefijo);
        assert.match(validar(p12(firma, firma), '0990012345001').mensaje, /no coincide/);
    }
});

test('lee el RUC de la extensión propia de cada entidad', () => {
    for (const id of ['1.3.6.1.4.1.59382.3.11', '1.3.6.1.4.1.47286.102.3.11', '1.3.6.1.4.1.55519.1.1.1.5.2.4']) {
        const value = forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.UTF8, false, RUC)).getBytes();
        const firma = certificado({ nombre: 'Persona', emisor: entidad, sujeto: [cedula], extensiones: [{ id, value }] });
        assert.equal(validar(p12(firma, firma)).datos?.ruc, RUC, id);
    }
});

test('cada rechazo dice el motivo en la consola, sin datos de la persona', t => {
    const avisos = [];
    t.mock.method(console, 'warn', (...a) => avisos.push(a.join(' ')));
    const sinRuc = certificado({ nombre: 'Ana Pérez', emisor: entidad, sujeto: [cedula] });
    const r = validar(p12(sinRuc, sinRuc));
    assert.match(r.mensaje, /no tiene el RUC/);
    assert.deepEqual([r.motivo, r.entidad], ['el certificado no trae RUC', 'Entidad de prueba']);   // los guarda el backend
    const mala = validarP12(p12(buena, buena), 'ClaveMala1', RUC, [x509(entidad)]);
    assert.deepEqual([mala.motivo, mala.entidad], ['contraseña incorrecta', '']);
    assert.match(validar(Buffer.from('esto no es una firma')).mensaje, /no es una firma/);
    validar(p12(buena, buena), '0990012345001');
    const motivos = [/no trae RUC.*Entidad de prueba.*2\.5\.4\.5/, /contraseña incorrecta/, /no es una firma \(otro tipo de archivo\).*inicio/, /es de otro RUC/];
    assert.equal(avisos.length, motivos.length);
    motivos.forEach((m, i) => assert.match(avisos[i], m));
    assert.doesNotMatch(avisos.join(), /Ana|1790012345|0990012345|ClaveMala1/);
});

// ── El archivo ───────────────────────────────────────────────────────────────
test('abre la firma con bytes de más al final o guardada como texto', () => {
    const { leerP12 } = require('../services/signer');
    const bien = p12(buena, buena), b64 = bien.toString('base64');
    const casos = {
        'salto de línea': Buffer.concat([bien, Buffer.from('\r\n')]),
        'ceros': Buffer.concat([bien, Buffer.alloc(500)]),
        'base64': Buffer.from(b64),
        'base64 en líneas, con BOM': Buffer.from('\ufeff' + b64.replace(/(.{64})/g, '$1\r\n')),
        'PEM': Buffer.from(`-----BEGIN PKCS12-----\n${b64}\n-----END PKCS12-----\n`),
    };
    for (const [caso, archivo] of Object.entries(casos)) {
        assert.equal(validar(archivo).datos?.ruc, RUC, caso);
        assert.ok(leerP12(archivo, 'x'), caso);                                  // así se abre al firmar
        assert.match(validarP12(archivo, 'otra', RUC, [x509(entidad)]).mensaje, /^Contraseña incorrecta/, caso);
        assert.match(validar(archivo, '0990012345001').mensaje, /no coincide/, caso);
    }
});

test('dice qué archivo es cuando no es una firma, sin culpar a la contraseña', () => {
    const con = (hex, n = 6300) => Buffer.concat([Buffer.from(hex, 'hex'), Buffer.alloc(n, 65)]);
    const casos = [
        [con('504b030414'), 'no es una firma (zip)', /comprimido/],
        [con('526172211a07'), 'no es una firma (rar)', /comprimido/],
        [con('377abcaf271c'), 'no es una firma (7z)', /comprimido/],
        [Buffer.from('%PDF-1.7'), 'no es una firma (pdf)', /no es una firma/],
        [con('89504e470d0a1a0a'), 'no es una firma (imagen)', /no es una firma/],
        [con('feedfeed00000002'), 'no es una firma (almacén de Java)', /no es una firma/],
        [Buffer.from('<!DOCTYPE html><p>Error</p>'), 'no es una firma (otro tipo de archivo)', /no es una firma/],
        [Buffer.alloc(0), 'no es una firma (vacío)', /no es una firma/],
        [Buffer.from(x509(buena).raw), 'no es una firma (sin la llave)', /no es una firma/],
        [Buffer.from(x509(buena).toString()), 'no es una firma (sin la llave)', /no es una firma/],
        [p12(buena, buena).subarray(0, 1500), 'archivo incompleto', /incompleto/],
    ];
    for (const [archivo, motivo, mensaje] of casos) {
        const r = validar(archivo);
        assert.equal(r.ok, false, motivo);
        assert.equal(r.motivo, motivo);
        assert.match(r.mensaje, mensaje);
        assert.doesNotMatch(r.mensaje, /contraseña/i);
    }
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
            assert.match(validarP12(archivo, clave + 'ñ', RUC, entidades).mensaje, /^Contraseña incorrecta/);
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
