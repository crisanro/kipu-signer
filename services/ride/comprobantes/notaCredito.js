// services/ride/comprobantes/notaCredito.js
'use strict';
const { toArray, DOCS_SUSTENTO, renderComprobante } = require('../helpers');

async function renderNotaCredito(comprobante, emisor, estadoFactura, fechaAuth, formato) {
    const info       = comprobante.infoNotaCredito;
    const tipoDocMod = DOCS_SUSTENTO[info.codDocModificado] || info.codDocModificado || '-';
    const numDocMod  = info.numDocModificado ? `Nro. ${info.numDocModificado}` : '';

    return renderComprobante(formato, {
        infoTrib:   comprobante.infoTributaria,
        info,
        titulo:     'N O T A   D E   C R É D I T O',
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
            { label: 'Motivo',              valor: info.motivo || '-',                  labelW: 42  },
        ],
        cuerpo:     (doc, y) => formato.dibujarItems(doc, toArray(comprobante.detalles?.detalle), y),
        impuestos:  toArray(info.totalConImpuestos?.totalImpuesto),
        resumen: {
            totalSinImpuestos: info.totalSinImpuestos,
            totalDescuento:    0,
            importeTotal:      info.valorModificacion,
            propina:           0,
        },
        labelTotal: 'VALOR DE MODIFICACIÓN',
        pagos:      null,                        // la nota de crédito no lleva formas de pago
        infoAdc:    toArray(comprobante.infoAdicional?.campoAdicional),
    });
}

module.exports = { renderNotaCredito };
