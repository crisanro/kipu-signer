// RIDE de la guía de remisión (codDoc 06) en A4 y tickets.
// Correr con: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

const { generarPDFStream, streamToBuffer } = require('../services/ride');
const { cantidadLegible } = require('../services/ride/comprobantes/guiaRemision');

const item = (n, descripcion = `PRODUCTO ${n}`) =>
    `<detalle><codigoInterno>P${n}</codigoInterno><descripcion>${descripcion}</descripcion><cantidad>${n}.500000</cantidad></detalle>`;

const destinatario = (items, extra = '') => `<destinatario><identificacionDestinatario>0999999999001</identificacionDestinatario>
<razonSocialDestinatario>CLIENTE</razonSocialDestinatario><dirDestinatario>GUAYAQUIL</dirDestinatario>
<motivoTraslado>Venta</motivoTraslado>${extra}<detalles>${items}</detalles></destinatario>`;

const SUSTENTO = `<codDocSustento>01</codDocSustento><numDocSustento>001-001-000000007</numDocSustento>
<numAutDocSustento>3112202601179999999900110010010000000071234567811</numAutDocSustento>
<fechaEmisionDocSustento>31/12/2026</fechaEmisionDocSustento>`;

const guia = (destinatarios, info = '') => `<?xml version="1.0"?><guiaRemision version="1.1.0" id="comprobante">
<infoTributaria><ambiente>1</ambiente><tipoEmision>1</tipoEmision><razonSocial>EMPRESA DE PRUEBA S.A.</razonSocial>
<ruc>1799999999001</ruc><claveAcceso>3112202606179999999900110010020000001231234567811</claveAcceso><codDoc>06</codDoc>
<estab>001</estab><ptoEmi>002</ptoEmi><secuencial>000000123</secuencial><dirMatriz>AV. AMAZONAS</dirMatriz></infoTributaria>
<infoGuiaRemision><dirEstablecimiento>LOCAL 5</dirEstablecimiento><dirPartida>BODEGA NORTE</dirPartida>
<razonSocialTransportista>TRANSPORTES DE PRUEBA</razonSocialTransportista><tipoIdentificacionTransportista>04</tipoIdentificacionTransportista>
<rucTransportista>1799999999001</rucTransportista><obligadoContabilidad>SI</obligadoContabilidad>
<fechaIniTransporte>31/12/2026</fechaIniTransporte><fechaFinTransporte>01/01/2027</fechaFinTransporte><placa>PBA1234</placa></infoGuiaRemision>
<destinatarios>${destinatarios}</destinatarios>${info}</guiaRemision>`;

async function pdf(xml, formato, emisor = { contribuyente_especial: null }) {
    const buf = await streamToBuffer(await generarPDFStream(xml, emisor, 'AUTORIZADO', '31/12/2026 10:00:00', formato));
    assert.equal(buf.subarray(0, 4).toString(), '%PDF');
    return { hojas: (buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length };
}

const muchos = (n, texto) => Array.from({ length: n }, (_, i) => item(i + 1, texto)).join('');
const LARGO  = 'TEXTO LARGO DE PRUEBA '.repeat(14).slice(0, 300);
const CAMPOS = `<infoAdicional>${Array.from({ length: 15 }, (_, i) =>
    `<campoAdicional nombre="Campo ${i}">${LARGO}</campoAdicional>`).join('')}</infoAdicional>`;

for (const formato of ['a4', 't80', 't58']) {
    test(`una guía normal cabe en una hoja (${formato})`, async () => {
        const info = '<infoAdicional><campoAdicional nombre="Conductor">CHOFER</campoAdicional></infoAdicional>';
        assert.equal((await pdf(guia(destinatario(muchos(3), SUSTENTO), info), formato)).hojas, 1);
    });

    test(`sin factura, sin código y sin información adicional (${formato})`, async () => {
        const sinCodigo = '<detalle><descripcion>CAJA</descripcion><cantidad>1.000000</cantidad></detalle>';
        assert.equal((await pdf(guia(destinatario(sinCodigo)), formato)).hojas, 1);
    });
}

test('A4: muchos productos siguen en otras hojas, sin hojas de más', async () => {
    // 100 filas de 16 pt: unas 26 en la primera hoja y 47 en cada una de las otras
    assert.equal((await pdf(guia(destinatario(muchos(100), SUSTENTO)), 'a4')).hojas, 3);
});

test('tickets: todo en una sola tira aunque haya muchos productos y textos largos', async () => {
    for (const formato of ['t80', 't58']) {
        assert.equal((await pdf(guia(destinatario(muchos(60, LARGO), SUSTENTO), CAMPOS), formato)).hojas, 1);
    }
});

test('A4: textos de 300 caracteres, 15 campos, varios destinatarios y la marca del plan gratis', async () => {
    const varios = destinatario(muchos(8, LARGO), SUSTENTO).repeat(3);
    const { hojas } = await pdf(guia(varios, CAMPOS), 'a4', { marca_kipu: true });
    assert.ok(hojas >= 3 && hojas <= 5, `salieron ${hojas} hojas`);
});

test('las cantidades salen sin ceros de más', () => {
    assert.deepEqual(['3.000000', '12.500000', '100', '0.000001', '10.000000'].map(cantidadLegible),
                     ['3', '12.5', '100', '0.000001', '10']);
});
