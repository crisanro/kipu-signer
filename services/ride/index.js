// services/ride/index.js
//
// Punto de entrada principal del generador de RIDE.
// Detecta el tipo de comprobante y el formato de impresión,
// y delega al render correcto.
//
// Uso desde el microservicio:
//   const { generarPDFStream } = require('./services/ride');
//   const stream = await generarPDFStream(xmlString, emisor, 'AUTORIZADO', fechaAuth, 'a4');

'use strict';

const { XMLParser }    = require('fast-xml-parser');
const { detectarTipo } = require('./helpers');

// ── Formatos disponibles ───────────────────────────────────────────────────────
const formatoA4  = require('./formatos/a4');
const formatoT80 = require('./formatos/t80');
const formatoT58 = require('./formatos/t58');

const FORMATOS = {
    'a4':  formatoA4,
    't80': formatoT80,
    't58': formatoT58,
};

const { renderFactura }           = require('./comprobantes/factura');
const { renderNotaCredito }       = require('./comprobantes/notaCredito');
const { renderNotaDebito }        = require('./comprobantes/notaDebito');
const { renderGuiaRemision }      = require('./comprobantes/guiaRemision');
const { renderRetencion }         = require('./comprobantes/retencion');
const { renderLiquidacionCompra } = require('./comprobantes/liquidacionCompra');

const RENDERS = {
    '01': renderFactura,
    '03': renderLiquidacionCompra,
    '04': renderNotaCredito,
    '05': renderNotaDebito,
    '06': renderGuiaRemision,
    '07': renderRetencion,
};

// ── Parser XML ─────────────────────────────────────────────────────────────────
const parser = new XMLParser({
    ignoreAttributes:    false,
    attributeNamePrefix: "@_",
    parseTagValue:       false,
    trimValues:          true,
    numberParseOptions:  { leadingZeros: true, skipLike: /\d{10,}/ }
});

// ── FUNCIÓN PRINCIPAL ──────────────────────────────────────────────────────────
// xmlString    — XML del comprobante (firmado o autorizado)
// emisor       — objeto emisor del backend { contribuyente_especial, ... }
// estadoFactura — 'FIRMADO' | 'AUTORIZADO'
// fechaAuth    — string fecha/hora de autorización SRI (null si no autorizado)
// formatoKey   — 'a4' | 't80' | 't58' (default: 'a4')
//
// Retorna un Stream legible con el PDF generado.
async function generarPDFStream(
    xmlString,
    emisor,
    estadoFactura   = 'FIRMADO',
    fechaAuth       = null,
    formatoKey      = 'a4'
) {
    // ── Validar parámetros ─────────────────────────────────────────────────────
    if (!xmlString || typeof xmlString !== 'string') {
        throw new Error('[RIDE] xmlString es requerido y debe ser string.');
    }

    // ── Parsear XML ────────────────────────────────────────────────────────────
    let xmlObj;
    try {
        xmlObj = parser.parse(xmlString);
    } catch (e) {
        throw new Error(`[RIDE] Error parseando XML: ${e.message}`);
    }

    // ── Detectar tipo de comprobante ───────────────────────────────────────────
    let tipoInfo;
    try {
        tipoInfo = detectarTipo(xmlObj);
    } catch (e) {
        throw new Error(`[RIDE] ${e.message}`);
    }

    const { codDoc, comprobante } = tipoInfo;

    // ── Seleccionar render ─────────────────────────────────────────────────────
    const renderFn = RENDERS[codDoc];
    if (!renderFn) {
        throw new Error(
            `[RIDE] Tipo de comprobante '${codDoc}' no soportado aún. ` +
            `Tipos disponibles: ${Object.keys(RENDERS).join(', ')}`
        );
    }

    // ── Seleccionar formato ────────────────────────────────────────────────────
    const fmtKey  = String(formatoKey || 'a4').toLowerCase();
    const formato = FORMATOS[fmtKey];
    if (!formato) {
        throw new Error(
            `[RIDE] Formato '${fmtKey}' no existe. ` +
            `Formatos disponibles: ${Object.keys(FORMATOS).join(', ')}`
        );
    }

    // ── Marca de Kipu en el pie (emisor.marca_kipu, la decide el backend) ──────
    // Copia del formato cuyo pie ya conoce al emisor: así los comprobantes no
    // cambian (algunos dibujan el pie donde no tienen al emisor a mano).
    const formatoEmisor = Object.create(formato);
    formatoEmisor.dibujarPieFinal = (doc, y) => formato.dibujarPieFinal(doc, y, emisor);
    // Igual con la cabecera (logo de la empresa): los tickets la llaman sin el emisor
    formatoEmisor.dibujarCabecera = (doc, infoTrib, labelTipo, datosExtra, estadoFactura, fechaAuth) =>
        formato.dibujarCabecera(doc, infoTrib, labelTipo, datosExtra, estadoFactura, fechaAuth, emisor);

    // ── Generar PDF ────────────────────────────────────────────────────────────
    try {
        const stream = await renderFn(comprobante, emisor, estadoFactura, fechaAuth, formatoEmisor);
        return stream;
    } catch (e) {
        console.error(`[RIDE] ❌ Error generando PDF:`, e.message);
        throw e;
    }
}

// ── Convertir stream a buffer ──────────────────────────────────────────────────
// Utilidad para cuando necesitas el PDF como Buffer en vez de Stream.
function streamToBuffer(stream) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        stream.on('data',  chunk => chunks.push(chunk));
        stream.on('end',   ()    => resolve(Buffer.concat(chunks)));
        stream.on('error', err   => reject(err));
    });
}

module.exports = { generarPDFStream, streamToBuffer };