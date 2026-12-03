// services/ride/comprobantes/factura.js
'use strict';
const { toArray, renderComprobante } = require('../helpers');

async function renderFactura(comprobante, emisor, estadoFactura, fechaAuth, formato) {
    const info = comprobante.infoFactura;
    return renderComprobante(formato, {
        infoTrib:   comprobante.infoTributaria,
        info,
        titulo:     'F A C T U R A',
        emisor, estadoFactura, fechaAuth,
        persona: {
            razonSocial:    info.razonSocialComprador,
            identificacion: info.identificacionComprador,
            fechaEmision:   info.fechaEmision,
        },
        direccionA4: info.direccionComprador,   // la del comprador, no la del emisor
        extraFilas:  info.guiaRemision ? [{ label: 'Guía Remisión', valor: info.guiaRemision, labelW: 75 }] : [],
        cuerpo:      (doc, y) => formato.dibujarItems(doc, toArray(comprobante.detalles?.detalle), y),
        impuestos:   toArray(info.totalConImpuestos?.totalImpuesto),
        resumen: {
            totalSinImpuestos:       parseFloat(info.totalSinImpuestos || 0),
            totalDescuento:          parseFloat(info.totalDescuento    || 0),
            importeTotal:            parseFloat(info.importeTotal      || 0),
            propina:                 parseFloat(info.propina           || 0),
            importeTotalSinSubsidio: info.importeTotalSinSubsidio || null,
            ahorroSubsidio:          parseFloat(info.ahorroSubsidio || 0),
        },
        labelTotal: 'VALOR TOTAL',
        pagos:      toArray(info.pagos?.pago),
        infoAdc:    toArray(comprobante.infoAdicional?.campoAdicional),
    });
}

module.exports = { renderFactura };
