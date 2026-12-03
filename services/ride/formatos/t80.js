// services/ride/formatos/t80.js
//
// Layout para impresora térmica de 80mm (ancho papel ~80mm, área imprimible ~72mm = 204px a 72dpi)
// Uso típico: punto de venta, restaurantes, tiendas.
// El dibujo está en ticket.js; aquí, las medidas y lo propio de este ancho.

'use strict';

const { crearFormatoTicket } = require('./ticket');

// ── Dimensiones 80mm ───────────────────────────────────────────────────────────
const T80 = {
    margin:      8,
    pageWidth:   204,   // ~72mm a 72dpi
    fontSmall:   6,
    fontNormal:  7,
    fontLarge:   9,
    fontTitle:   10,
    rowH:        12,
    lineGap:     2,
    separador:   '------------------------------------------------',
    logoAltoMax: 50,
};

module.exports = {
    T80,
    ...crearFormatoTicket(T80, {
        nombre:    '80mm',
        fila:      0.55,                  // ancho de la etiqueta en las filas label + valor
        cabecera:  { yInicio: 10, espacioLogo: 4, fuenteNombreComercial: T80.fontNormal,
                     restaLeyenda: 2, fuenteClave: 5 },
        textos:    { contribuyenteEspecial: 'Contribuyente Especial',
                     obligado:              'Obligado a llevar contabilidad',
                     subtotalSinImpuestos:  'Subtotal sin impuestos' },
        qr:        { ancho: 80, alto: 88, correccion: 'M', soloAutorizado: false },
        comprador: { cliente: 45, id: 20, fecha: 35, extra: 80 },
        items:     { cantW: 24, descX: 28, guion: 2, espaciosSinDescuento: '            ' },
        totales:   { etiqueta: 0.62, etiquetaTotal: 0.55, fondoTotal: false },
        infoAdicional: 70,
        formaPago: 0.65,
        pie:       { antes: 6, despues: 10 },
    }),
};
