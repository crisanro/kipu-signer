// services/ride/comprobantes/notaDebito.js
'use strict';
const { toArray, DOCS_SUSTENTO, renderComprobante, conEspacio } = require('../helpers');

async function renderNotaDebito(comprobante, emisor, estadoFactura, fechaAuth, formato) {
    const info       = comprobante.infoNotaDebito;
    const motivos    = toArray(comprobante.motivos?.motivo);
    const tipoDocMod = DOCS_SUSTENTO[info.codDocModificado] || info.codDocModificado || '-';
    const numDocMod  = info.numDocModificado ? `Nro. ${info.numDocModificado}` : '';

    return renderComprobante(formato, {
        infoTrib:   comprobante.infoTributaria,
        info,
        titulo:     'N O T A   D E   D É B I T O',
        emisor, estadoFactura, fechaAuth,
        persona: {
            razonSocial:    info.razonSocialComprador,
            identificacion: info.identificacionComprador,
            fechaEmision:   info.fechaEmision,
        },
        direccionA4: null,
        extraFilas: [
            { label: 'Doc. que Modifica',   valor: `${tipoDocMod} ${numDocMod}`.trim(), labelW: 90  },
            { label: 'Fecha Doc. Sustento', valor: info.fechaEmisionDocSustento || '-', labelW: 100 },
        ],
        cuerpo:     (doc, y) => _dibujarMotivos(doc, motivos, y, formato),
        impuestos:  toArray(info.impuestos?.impuesto),
        resumen: {
            totalSinImpuestos: parseFloat(info.totalSinImpuestos || 0),
            totalDescuento:    0,
            importeTotal:      parseFloat(info.valorTotal || info.totalSinImpuestos || 0),
            propina:           0,
        },
        labelTotal: 'VALOR TOTAL',
        pagos:      toArray(info.pagos?.pago),
        infoAdc:    toArray(comprobante.infoAdicional?.campoAdicional),
    });
}

// ── Motivos (exclusivo de NDB) ───────────────────────────────────────────────
function _dibujarMotivos(doc, motivos, yActual, formato) {
    if (!motivos.length) return yActual;

    const isTermico = formato.T80 || formato.T58;
    const dims      = formato.A4 || formato.T80 || formato.T58;
    const x         = dims?.margin || 30;
    const ancho     = dims ? (dims.pageWidth || 595) - 2 * (dims.margin || 30) : 535;
    const rowH      = dims?.rowH || 14;
    const fontSize  = isTermico ? 7 : 8;

    let y = yActual + (isTermico ? 4 : 10);

    // Header
    doc.fontSize(fontSize).fillColor('#555555');
    doc.text('MOTIVOS', x, y, { width: ancho * 0.7 });
    doc.text('VALOR', x + ancho * 0.7, y, { width: ancho * 0.3, align: 'right' });
    y += rowH;

    doc.moveTo(x, y).lineTo(x + ancho, y).strokeColor('#cccccc').lineWidth(0.5).stroke();
    y += 2;

    doc.fillColor('#000000');
    motivos.forEach(m => {
        const razon = m.razon || '';
        const valor = parseFloat(m.valor || 0).toFixed(2);
        const alto  = Math.max(rowH, doc.fontSize(fontSize).heightOfString(razon, { width: ancho * 0.7 }) + 1);
        if (!isTermico) y = conEspacio(doc, y, alto);
        doc.fontSize(fontSize).text(razon, x, y, { width: ancho * 0.7 });
        doc.text(`$${valor}`, x + ancho * 0.7, y, { width: ancho * 0.3, align: 'right' });
        y += alto;
    });

    return y + (isTermico ? 4 : 10);
}

module.exports = { renderNotaDebito };