// services/ride/comprobantes/liquidacionCompra.js
'use strict';
const { toArray, renderComprobante } = require('../helpers');

async function renderLiquidacionCompra(comprobante, emisor, estadoFactura, fechaAuth, formato) {
    const info = comprobante.infoLiquidacionCompra;
    return renderComprobante(formato, {
        infoTrib:   comprobante.infoTributaria,
        info,
        titulo:     'L I Q U I D A C I Ó N   D E   C O M P R A',
        emisor, estadoFactura, fechaAuth,
        persona: {                              // el proveedor
            razonSocial:    info.razonSocialProveedor,
            identificacion: info.identificacionProveedor,
            fechaEmision:   info.fechaEmision,
        },
        direccionA4: info.direccionProveedor,   // la del proveedor, no la del emisor
        extraFilas:  [],
        cuerpo:      (doc, y) => formato.dibujarItems(doc, toArray(comprobante.detalles?.detalle), y),
        impuestos:   toArray(info.totalConImpuestos?.totalImpuesto),
        resumen: {
            totalSinImpuestos: parseFloat(info.totalSinImpuestos || 0),
            totalDescuento:    parseFloat(info.totalDescuento    || 0),
            importeTotal:      parseFloat(info.importeTotal      || 0),
            propina:           0,
        },
        labelTotal: 'VALOR TOTAL',
        pagos:      toArray(info.pagos?.pago),
        infoAdc:    toArray(comprobante.infoAdicional?.campoAdicional),
    });
}

module.exports = { renderLiquidacionCompra };
