//services/signer.js
const { SignedXml } = require('xml-crypto');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const forge = require('node-forge');

// ── Tope de iteraciones al abrir un .p12 ─────────────────────────────────────
// El .p12 dice cuántas veces repetir la derivación de su llave (MAC, partes
// cifradas, llave privada) y forge no pone tope. Un archivo armado con miles de
// millones dejaba el firmador ocupado horas, sin firmar ni hacer PDFs para nadie.
// Las firmas reales usan ~2.000 a 10.000 por derivación (unas pocas por archivo),
// pero las creadas con Java 8 u 11 usan 50.000 y 100.000 y suman 300.000 o más:
// el tope no se puede bajar sin rechazarlas. Lo que se cuida es el costo de cada una.
// El tope va en las funciones de derivación, no en una revisión previa del
// archivo: así también cubre las llaves que vienen dentro de una parte cifrada.
const MAX_ITERACIONES_P12 = parseInt(process.env.P12_MAX_ITERACIONES || '500000', 10);
const MENSAJE_ITERACIONES = 'La firma electrónica tiene una protección fuera de lo normal y no se puede usar. Descárgala de nuevo de tu proveedor de firma.';
let iteracionesRestantes = null;   // solo mientras leerP12 abre un archivo

function _conTope(derivar, posIteraciones, peso = () => 1) {
    return function (...args) {
        if (iteracionesRestantes !== null) {
            const iteraciones = Number(args[posIteraciones]) * peso(args);
            if (!(iteraciones >= 1 && iteraciones <= iteracionesRestantes)) {
                const error = new Error(MENSAJE_ITERACIONES);
                error.code = 'P12_ITERACIONES';
                throw error;
            }
            iteracionesRestantes -= iteraciones;
        }
        return derivar.apply(this, args);
    };
}
// SHA-384 y SHA-512 cuestan en forge unas 4 veces más que SHA-1: gastan 4 veces el tope
const _pesoMac = args => (args[5] && args[5].digestLength > 32 ? 4 : 1);
// forge le pasa el hash como objeto y eso lo obliga a derivar en JavaScript; con el
// nombre usa el de Node: el mismo resultado, mucho más rápido.
const _pbkdf2 = forge.pkcs5.pbkdf2;
let claveEnUtf8 = false;           // solo mientras leerP12 abre un archivo
const _pbkdf2Nativo = (clave, sal, iteraciones, largo, md) =>
    _pbkdf2(claveEnUtf8 ? forge.util.encodeUtf8(clave) : clave, sal, iteraciones, largo, (md && md.algorithm) || md);
forge.pkcs12.generateKey        = _conTope(forge.pkcs12.generateKey, 3, _pesoMac);  // MAC
forge.pki.pbe.generatePkcs12Key = _conTope(forge.pki.pbe.generatePkcs12Key, 3);  // cifrado PKCS#12
forge.pkcs5.pbkdf2              = _conTope(_pbkdf2Nativo, 2);                    // cifrado PBES2

// ── Qué archivo es, antes de probar la contraseña ────────────────────────────
// Un .p12 empieza con 0x30. Si empieza con otra cosa, el cliente eligió otro archivo.
const TIPOS_ARCHIVO = [
    ['zip', /^PK/], ['rar', /^Rar!/], ['7z', /^7z\xbc\xaf/], ['pdf', /^%PDF/],
    ['imagen', /^(\x89PNG|\xff\xd8\xff|GIF8)/], ['almacén de Java', /^(\xfe\xed\xfe\xed|\xce\xce\xce\xce)/],
];
function _errorDeArchivo(motivo, mensaje) {
    return Object.assign(new Error(motivo), { code: 'P12_ARCHIVO', motivo, mensaje });
}
const _noEsFirma = tipo => _errorDeArchivo(`no es una firma (${tipo})`,
    ['zip', 'rar', '7z'].includes(tipo)
        ? "Ese archivo está comprimido. Ábrelo y sube el archivo .p12 que está dentro."
        : "Ese archivo no es una firma electrónica. Descarga de nuevo el archivo .p12 desde la página de tu proveedor de firma y súbelo sin cambiarle el nombre.");

// Devuelve el .p12 listo para abrir. Hay proveedores y correos que lo entregan como texto
// (base64) o con bytes de más al final: Windows los abre igual, y aquí también.
function _prepararP12(buffer) {
    if (!buffer.length) throw _noEsFirma('vacío');
    let binario = buffer.toString('latin1');
    if (binario[0] !== '0') {
        const tipo = TIPOS_ARCHIVO.find(([, inicio]) => inicio.test(binario));
        if (tipo) throw _noEsFirma(tipo[0]);
        const texto = binario.replace(/^\xef\xbb\xbf/, '').replace(/-----[A-Z0-9 #]+-----/g, '').replace(/\s+/g, '');
        binario = /^[A-Za-z0-9+/]+=*$/.test(texto) ? Buffer.from(texto, 'base64').toString('latin1') : '';
        if (binario[0] !== '0') throw _noEsFirma('otro tipo de archivo');
    }
    const lector = forge.util.createBuffer(binario);
    try {
        forge.asn1.fromDer(lector, { parseAllBytes: false });
    } catch (e) {
        if (!/^Too few bytes/.test(e.message)) throw e;
        throw _errorDeArchivo('archivo incompleto',
            "El archivo de tu firma está incompleto. Descárgalo de nuevo desde la página de tu proveedor de firma y vuelve a subirlo.");
    }
    return binario.slice(0, binario.length - lector.length());   // sin lo que sobra al final
}

// Abre el .p12 (sincrónico: nadie más usa el contador mientras tanto).
// Con cifrado PBES2 la contraseña va en UTF-8 (así lo hacen OpenSSL y Java), pero
// forge la usa sin convertir: con ñ o tildes decía "contraseña incorrecta". Si en
// UTF-8 no abre, se prueba como antes, por los archivos hechos de esa otra forma.
// Los dos intentos comparten el tope de iteraciones.
function leerP12(p12Buffer, password) {
    const der = _prepararP12(p12Buffer);
    const abrir = enUtf8 => {
        claveEnUtf8 = enUtf8;
        return forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, password);
    };
    iteracionesRestantes = MAX_ITERACIONES_P12;
    try {
        if (!/[^\x00-\x7f]/.test(password || '')) return abrir(false);   // sin ñ ni tildes da igual
        try {
            return abrir(true);
        } catch (e) {
            if (e.code === 'P12_ITERACIONES') throw e;
            return abrir(false);
        }
    } finally {
        iteracionesRestantes = null;
        claveEnUtf8 = false;
    }
}

function _seleccionarCertDeFirma(p12) {
    const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
    let targetBag = bags.find(b => {
        if (!b.cert || b.cert.cA) return false;
        const ku = b.cert.getExtension('keyUsage');
        return ku && ku.digitalSignature === true && ku.nonRepudiation === true;
    });
    if (!targetBag) {
        targetBag = bags.find(b => {
            if (!b.cert || b.cert.cA) return false;
            const ku = b.cert.getExtension('keyUsage');
            return ku && ku.digitalSignature === true;
        });
    }
    if (!targetBag) targetBag = bags.find(b => b.cert && !b.cert.cA);
    if (!targetBag) throw new Error("[Signer] No se encontró certificado de firma digital en el P12.");

    const localKeyId = targetBag.attributes?.localKeyId ? targetBag.attributes.localKeyId[0] : null;
    return { cert: targetBag.cert, localKeyId };
}

function _seleccionarLlaveDeFirma(p12, localKeyIdCert) {
    const keyBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [];
    if (keyBags.length === 0) throw new Error("[Signer] No se encontraron llaves privadas en el P12.");
    if (keyBags.length === 1) return keyBags[0].key;

    if (localKeyIdCert) {
        const certKeyIdHex = Buffer.from(localKeyIdCert).toString('hex');
        const matchById = keyBags.find(bag => {
            const keyId = bag.attributes?.localKeyId?.[0];
            if (!keyId) return false;
            return Buffer.from(keyId).toString('hex') === certKeyIdHex;
        });
        if (matchById) return matchById.key;
    }
    return keyBags[keyBags.length - 1].key;
}

// ── Quién emitió la firma ────────────────────────────────────────────────────
// El RUC va escrito en el certificado, así que cualquiera puede fabricarse un .p12
// con el RUC de otro. Solo vale si lo emitió una entidad acreditada en Ecuador.
// Se confía en cada autoridad de la lista, sin exigir la cadena hasta la raíz: dos
// entidades firman con raíces que FirmaEC no publica.
const ENTIDADES = fs.readFileSync(path.join(__dirname, '../certs/entidades-ecuador.pem'), 'utf8')
    .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)
    .map(pem => new crypto.X509Certificate(pem));

const _firmadoPor = (cert, autoridades) => autoridades.some(a => a.ca && cert.verify(a.publicKey));
const _aX509 = cert => new crypto.X509Certificate(
    Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), 'binary'));

// Directo por una entidad de la lista, o por una autoridad nueva de esa entidad que
// venga dentro del .p12 (las entidades renuevan sus autoridades cada cierto tiempo).
// Se miran pocas: un archivo lleno de certificados obligaba a miles de comprobaciones.
const MAX_INTERMEDIAS = 5;
function _emitidoPorEntidad(cert, p12, entidades) {
    const x509 = _aX509(cert);
    if (_firmadoPor(x509, entidades)) return true;
    const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
    const intermedias = bags.filter(b => b.cert && b.cert !== cert && cert.isIssuer(b.cert))
        .slice(0, MAX_INTERMEDIAS).map(b => _aX509(b.cert));
    return _firmadoPor(x509, intermedias.filter(i => i.ca && _firmadoPor(i, entidades)));
}

// El certificado es público (va en cada factura): sin su llave no prueba nada.
function _llaveEsDelCertificado(llave, cert) {
    return !!llave && llave.n.equals(cert.publicKey.n) && llave.e.equals(cert.publicKey.e);
}

// Número de la llave en base64 (ds:CryptoBinary). Con cifras impares, Buffer.from
// pierde la última: el exponente 65537 ("10001") salía como 4096.
function _enteroBase64(n) {
    const hex = n.toString(16);
    return Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex').toString('base64');
}

function signInvoiceXmlCustom(xml, p12) {
    const { cert: certificate, localKeyId } = _seleccionarCertDeFirma(p12);
    const privateKey = _seleccionarLlaveDeFirma(p12, localKeyId);
    const keyPem = forge.pki.privateKeyToPem(privateKey);

    // 1. Quitar la cabecera XML
    const xmlSinHeader = xml.replace(/<\?xml.*?\?>/g, '').trim();

    // --- DATOS PARA XADES ---
    const certDer = forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes();
    const certHash = crypto.createHash('sha256').update(certDer, 'binary').digest('base64');
    const issuerName = certificate.issuer.attributes.map(attr => `${attr.shortName}=${attr.value}`).join(', ');
    const serialNumberDec = BigInt('0x' + certificate.serialNumber).toString();

    const signedPropsId = 'SignedProperties-' + crypto.randomBytes(4).toString('hex');

    // Bloque SignedProperties
    const signedPropertiesXml = `<xades:SignedProperties Id="${signedPropsId}" xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><xades:SignedSignatureProperties><xades:SigningTime>${new Date().toISOString()}</xades:SigningTime><xades:SigningCertificate><xades:Cert><xades:CertDigest><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>${certHash}</ds:DigestValue></xades:CertDigest><xades:IssuerSerial><ds:X509IssuerName>${issuerName}</ds:X509IssuerName><ds:X509SerialNumber>${serialNumberDec}</ds:X509SerialNumber></xades:IssuerSerial></xades:Cert></xades:SigningCertificate></xades:SignedSignatureProperties><xades:SignedDataObjectProperties><xades:DataObjectFormat ObjectReference="#comprobante"><xades:Description>Comprobante de Facturacion</xades:Description><xades:MimeType>text/xml</xades:MimeType></xades:DataObjectFormat></xades:SignedDataObjectProperties></xades:SignedProperties>`;

    // 2. Envolver en <root>
    const rootXml = `<root>${xmlSinHeader}<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><Object>${signedPropertiesXml}</Object></Signature></root>`;

    const sig = new SignedXml();
    sig.signingKey = keyPem;
    sig.signatureAlgorithm = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
    sig.canonicalizationAlgorithm = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";

    // ✅ Argumentos posicionales para Referencia 1: El Comprobante
    sig.addReference(
        "//*[@*[local-name()='id']='comprobante']",
        ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"],
        "http://www.w3.org/2001/04/xmlenc#sha256",
        "#comprobante"
    );

    // ✅ Referencia 2: Propiedades XAdES
    sig.addReference(
        `//*[@*[local-name()='Id']='${signedPropsId}']`,
        ["http://www.w3.org/TR/2001/REC-xml-c14n-20010315"],
        "http://www.w3.org/2001/04/xmlenc#sha256",
        `#${signedPropsId}`
    );

    // Forzar el atributo "Type"
    const originalCreateReferences = sig.createReferences.bind(sig);
    sig.createReferences = function (params) {
        let references = originalCreateReferences(params);
        return references.replace(
            `URI="#${signedPropsId}">`,
            `URI="#${signedPropsId}" Type="http://uri.etsi.org/01903#SignedProperties">`
        );
    };

    // 3. COMPUTAR FIRMA
    sig.computeSignature(rootXml);
    let signedRootXml = sig.getSignedXml();

    // 4. ENSAMBLAJE FINAL
    const signatureBlockMatch = signedRootXml.match(/<(\w+:)?Signature[\s\S]*?<\/\1Signature>/g);
    let signatureBlock = signatureBlockMatch[signatureBlockMatch.length - 1];

    const prefix = (signatureBlock.match(/<(\w+:)?Signature /) || [])[1] || '';
    const modulus = _enteroBase64(privateKey.n);
    const exponent = _enteroBase64(privateKey.e);

    const mainPem = forge.pki.certificateToPem(certificate).replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/[\r\n]/g, '');
    const x509CertsXml = `<${prefix}X509Certificate>${mainPem}</${prefix}X509Certificate>`;

    const keyInfoXml = `<${prefix}KeyInfo><${prefix}X509Data>${x509CertsXml}</${prefix}X509Data><${prefix}KeyValue><${prefix}RSAKeyValue><${prefix}Modulus>${modulus}</${prefix}Modulus><${prefix}Exponent>${exponent}</${prefix}Exponent></${prefix}RSAKeyValue></${prefix}KeyValue></${prefix}KeyInfo>`;

    signatureBlock = signatureBlock.replace(
        new RegExp(`</(${prefix})?SignatureValue>`),
        `</${prefix}SignatureValue>${keyInfoXml}`
    );
    signatureBlock = signatureBlock.replace(/<(\w+:)?Signature /, `<$1Signature Id="Signature" `);

    const finalObject = `<${prefix}Object><xades:QualifyingProperties Target="#Signature" xmlns:xades="http://uri.etsi.org/01903/v1.3.2#">${signedPropertiesXml}</xades:QualifyingProperties></${prefix}Object>`;
    signatureBlock = signatureBlock.replace(
        new RegExp(`</(${prefix})?Signature>`),
        `${finalObject}</${prefix}Signature>`
    );

    // Detectar el tag raíz del comprobante dinámicamente
    const tagRaizMatch = xmlSinHeader.match(/<(factura|notaCredito|notaDebito|comprobanteRetencion|guiaRemision|liquidacionCompra)[\s>]/);
    const tagRaiz = tagRaizMatch ? tagRaizMatch[1] : 'factura';

    return `<?xml version="1.0" encoding="UTF-8"?>\n${xmlSinHeader.replace(`</${tagRaiz}>`, `${signatureBlock}</${tagRaiz}>`)}`;
}

// ── RUC del certificado ──────────────────────────────────────────────────────
// Formato anterior: cada entidad lo pone en una extensión propia (lista de FirmaEC).
// Formato nuevo (ARCOTEL-2024-0176): en el sujeto, campo 2.5.4.97, como
// "VATEC-1716151413001" o "TINEC-…"; el serialNumber lleva solo la cédula ("IDCEC-…").
const OIDS_RUC = [
    '1.3.6.1.4.1.37947.3.11',          // Banco Central
    '1.3.6.1.4.1.37746.3.11',          // Security Data
    '1.3.6.1.4.1.59382.3.11',          // Lazzate (Enext)
    '1.3.6.1.4.1.18332.3.11',          // ANF AC
    '1.3.6.1.4.1.37442.3.11',          // ANF AC
    '1.3.6.1.4.1.56105.3.11',          // Alpha Technologies
    '1.3.6.1.4.1.59198.3.11',          // ArgosData
    '1.3.6.1.4.1.43745.1.3.11',        // Consejo de la Judicatura
    '1.3.6.1.4.1.34380.3.11',          // CorpNewBest
    '1.3.6.1.4.1.52643.3.11',          // Datil
    '1.3.6.1.4.1.55519.1.1.1.5.2.4',   // Registro Civil
    '1.3.6.1.4.1.57153.102.3.11',      // Eclipsoft
    '1.3.6.1.4.1.61305.3.11',          // FirmaSegura
    '1.3.6.1.4.1.47286.102.3.11',      // Uanataca
];
function _rucDelCertificado(cert) {
    const sujeto = tipo => cert.subject.attributes.filter(a => a.type === tipo).map(a => a.value);
    const lugares = [
        ...OIDS_RUC.map(id => cert.getExtension({ id })?.value),
        ...sujeto('2.5.4.97'),
        ...sujeto('2.5.4.5'),   // serialNumber
    ];
    for (const valor of lugares) {
        const ruc = String(valor ?? '').match(/\d{13}/);
        if (ruc) return ruc[0];
    }
    return '';
}

// Cada rechazo queda en la consola con su motivo técnico, para poder ayudar al cliente.
// Nunca la contraseña, el nombre, la cédula ni el RUC.
// motivo y entidad van también al backend, que los guarda para la página de Soporte.
function _rechazar(mensaje, motivo, detalle, entidad = '') {
    console.warn(`[Signer] Firma rechazada, ${motivo}:`, JSON.stringify(detalle ?? '').slice(0, 300));
    return { ok: false, mensaje, motivo, entidad: entidad.slice(0, 200) };
}
const _emisorDe = cert => cert.issuer.attributes.filter(a => ['O', 'CN'].includes(a.shortName)).map(a => a.value).join(' / ');

// entidades: solo lo cambian las pruebas
function validarP12(p12Buffer, password, rucEmisor, entidades = ENTIDADES) {
    try {
        const p12 = leerP12(p12Buffer, password);
        const { cert, localKeyId } = _seleccionarCertDeFirma(p12);

        if (!_llaveEsDelCertificado(_seleccionarLlaveDeFirma(p12, localKeyId), cert)) {
            return _rechazar("La llave de la firma no corresponde a su certificado. Descárgala de nuevo de tu proveedor de firma.",
                'la llave no es la del certificado', _emisorDe(cert), _emisorDe(cert));
        }
        if (!_emitidoPorEntidad(cert, p12, entidades)) {
            // Si es una entidad real que falta en la lista, se agrega
            return _rechazar("Esta firma no fue emitida por una entidad autorizada en Ecuador. Si la compraste a un proveedor autorizado, escríbenos a soporte@kipu.ec.",
                'emisor no reconocido', _emisorDe(cert), _emisorDe(cert));
        }

        const rucDetectado = _rucDelCertificado(cert);
        if (!rucDetectado) {
            // Los campos que trae (sin sus valores): si el RUC va en otro lugar, aquí se ve cuál es
            return _rechazar("Tu firma electrónica no tiene el RUC, y sin él no sirve para facturar. Pide a tu proveedor de firma una que incluya tu RUC.",
                'el certificado no trae RUC', { emisor: _emisorDe(cert), sujeto: cert.subject.attributes.map(a => a.type),
                    extensiones: cert.extensions.map(e => e.id).filter(id => !id.startsWith('2.5.29.')) }, _emisorDe(cert));
        }
        if (rucEmisor && rucDetectado !== rucEmisor) {
            return _rechazar("RUC no coincide.", 'es de otro RUC', _emisorDe(cert), _emisorDe(cert));
        }

        return {
            ok: true,
            datos: { ruc: rucDetectado, vence: cert.validity.notAfter, entidad: _emisorDe(cert).slice(0, 200) }
        };
    } catch (e) {
        // El inicio del archivo dice qué es; no trae datos de la persona
        const archivo = { bytes: p12Buffer.length, inicio: p12Buffer.subarray(0, 8).toString('hex') };
        if (e.code === 'P12_ARCHIVO') return _rechazar(e.mensaje, e.motivo, archivo);
        if (/not an PKCS#12 PFX/.test(e.message)) {   // un .cer u otro archivo sin la llave
            const { mensaje, motivo } = _noEsFirma('sin la llave');
            return _rechazar(mensaje, motivo, archivo);
        }
        if (e.code === 'P12_ITERACIONES') return _rechazar(e.message, 'demasiadas repeticiones');
        if (/Invalid password/.test(e.message)) {
            return _rechazar("Contraseña incorrecta. Escríbela igual que te la dio tu proveedor de firma, con sus mayúsculas y minúsculas, y vuelve a intentar.",
                'contraseña incorrecta', { bytes: p12Buffer.length });
        }
        return _rechazar("No pudimos abrir la firma. Comprueba que sea el archivo .p12 que te dio tu proveedor y que la contraseña sea la correcta. Si sigue igual, escríbenos a soporte@kipu.ec.",
            'no se pudo abrir', { error: e.message, ...archivo });
    }
}

module.exports = { signInvoiceXmlCustom, validarP12, leerP12 };