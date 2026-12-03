// services/ride/formatos/t58.js
//
// Layout para impresora térmica de 58mm (ancho papel ~58mm, área imprimible ~48mm = 164px a 72dpi)
// Uso típico: impresoras móviles, miniprinters Bluetooth, delivery.
// El dibujo está en ticket.js (el mismo de 80mm); aquí, las medidas y lo propio de
// este ancho: textos abreviados, QR solo si está autorizado y total con fondo gris.

'use strict';

const { crearFormatoTicket } = require('./ticket');

// ── Dimensiones 58mm ───────────────────────────────────────────────────────────
const T58 = {
    margin:      5,
    pageWidth:   164,   // ~48mm a 72dpi
    fontSmall:   5,
    fontNormal:  6,
    fontLarge:   8,
    fontTitle:   9,
    rowH:        10,
    lineGap:     1,
    colorGris:   '#eeeeee',
    separador:   '--------------------------------',
    logoAltoMax: 40,
};

module.exports = {
    T58,
    ...crearFormatoTicket(T58, {
        nombre:    '58mm',
        fila:      0.5,
        cabecera:  { yInicio: 8, espacioLogo: 3, fuenteNombreComercial: T58.fontSmall,
                     restaLeyenda: 1, fuenteClave: 4 },
        textos:    { contribuyenteEspecial: 'Contrib. Esp',
                     obligado:              'Obligado a llevar contab.',
                     subtotalSinImpuestos:  'Subtotal sin imp.' },
        qr:        { ancho: 60, alto: 66, correccion: 'L', soloAutorizado: true },
        comprador: { cliente: 38, id: 16, fecha: 30, extra: 60 },
        items:     { cantW: 18, descX: 22, guion: 1, espaciosSinDescuento: '       ' },
        totales:   { etiqueta: 0.6, etiquetaTotal: 0.5, fondoTotal: true },
        infoAdicional: 55,
        formaPago: 0.6,
        pie:       { antes: 4, despues: 8 },
    }),
};
