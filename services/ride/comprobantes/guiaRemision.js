// services/ride/comprobantes/guiaRemision.js
//
// RIDE de la guía de remisión (codDoc 06, Tabla 15 de la ficha técnica). Lleva el
// traslado (transportista, placa, partida, fechas) y, por cada destinatario, sus
// datos, el comprobante de venta que sustenta y la mercadería. Sin valores: no
// tiene totales ni formas de pago.
'use strict';
const PDFDocument = require('pdfkit');
const { PassThrough } = require('stream');
const { toArray, DOCS_SUSTENTO, parsearCampoAdicional, ticketConAltoExacto } = require('../helpers');

const TITULO = 'G U Í A   D E   R E M I S I Ó N';

async function renderGuiaRemision(comprobante, emisor, estadoFactura, fechaAuth, formato) {
    const info = comprobante.infoGuiaRemision;
    const p = {
        infoTrib: comprobante.infoTributaria,
        cabecera: {
            dirEstablecimiento:    info.dirEstablecimiento,
            obligadoContabilidad:  info.obligadoContabilidad,
            contribuyenteEspecial: info.contribuyenteEspecial,
        },
        info, emisor, estadoFactura, fechaAuth,
        destinatarios: toArray(comprobante.destinatarios?.destinatario),
        infoAdc:       toArray(comprobante.infoAdicional?.campoAdicional),
    };

    const dims = formato.T80 || formato.T58;
    if (dims) return ticketConAltoExacto(dims, doc => _dibujarTicket(doc, formato, dims, p));

    const doc    = new PDFDocument({ size: 'A4', margin: formato.A4.margin });
    const stream = new PassThrough();
    doc.pipe(stream);
    await _dibujarA4(doc, formato, p);
    doc.end();
    return stream;
}

// ── Datos comunes ──────────────────────────────────────────────────────────────

// "12.500000" → "12.5"; "3.000000" → "3"
function cantidadLegible(v) {
    const s = String(v ?? '').trim() || '0';
    return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

// "001001000000007" o "001-001-000000007" → "001-001-000000007"
function _numeroSustento(v) {
    const s = String(v || '').trim();
    return /^\d{15}$/.test(s) ? `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6)}` : s;
}

function _sustento(d) {
    const tipo = DOCS_SUSTENTO[d.codDocSustento] || d.codDocSustento || '';
    return `${tipo} ${_numeroSustento(d.numDocSustento)}`.trim();
}

const _codigo = (item) => {
    const c = item.codigoInterno || item.codigoAdicional || '';
    return c === 'S/C' ? '' : c;
};

// Descripción y, debajo, los detalles adicionales del producto (lote, serie…)
function _descripcion(item) {
    const extras = toArray(item.detallesAdicionales?.detAdicional)
        .map(d => `${d['@_nombre'] || ''}: ${d['@_valor'] || ''}`);
    return [item.descripcion || '', ...extras].join('\n');
}

// ── A4 ─────────────────────────────────────────────────────────────────────────
const _fondo = (doc) => doc.page.height - doc.page.margins.bottom;

// Si no caben `alto` puntos en lo que queda de la hoja, sigue en una nueva
function _conEspacio(doc, y, alto) {
    if (y + alto <= _fondo(doc)) return y;
    doc.addPage();
    return doc.page.margins.top;
}

async function _dibujarA4(doc, formato, p) {
    const A4 = formato.A4;
    const { info } = p;

    let y = await formato.dibujarCabecera(doc, p.infoTrib, TITULO, p.cabecera, p.estadoFactura, p.fechaAuth, p.emisor);

    y = _recuadroA4(doc, A4, [
        [['Transportista:', info.razonSocialTransportista]],
        [['Identificación:', info.rucTransportista], ['Placa:', info.placa]],
        [['Punto de partida:', info.dirPartida]],
        [['Inicio del traslado:', info.fechaIniTransporte], ['Fin del traslado:', info.fechaFinTransporte]],
    ], y);

    p.destinatarios.forEach(d => {
        y = _recuadroA4(doc, A4, [
            [['Destinatario:', d.razonSocialDestinatario]],
            [['Identificación:', d.identificacionDestinatario],
             ...(d.codEstabDestino ? [['Establecimiento:', d.codEstabDestino]] : [])],
            [['Punto de llegada:', d.dirDestinatario]],
            [['Motivo:', d.motivoTraslado]],
            ...(d.ruta              ? [[['Ruta:', d.ruta]]] : []),
            ...(d.docAduaneroUnico  ? [[['Doc. aduanero:', d.docAduaneroUnico]]] : []),
            ...(d.numDocSustento    ? [[['Comprobante de venta:', _sustento(d)],
                                        ['Fecha de emisión:', d.fechaEmisionDocSustento]]] : []),
            ...(d.numAutDocSustento ? [[['Autorización:', d.numAutDocSustento]]] : []),
        ], y);
        y = _tablaA4(doc, A4, toArray(d.detalles?.detalle), y) + 8;
    });

    y = _infoAdicionalA4(doc, formato, p.infoAdc, y);
    return formato.dibujarPieFinal(doc, y);
}

// Recuadro con filas de una o dos parejas etiqueta + valor. Crece con los textos largos.
function _recuadroA4(doc, A4, filas, y) {
    const PAD = 5, ETIQUETA = 98;
    doc.fontSize(A4.fontMedium);

    const medidas = filas.map(celdas => {
        const ancho = (A4.pageWidth - PAD * 2) / celdas.length;
        doc.font('Helvetica');
        const alto = Math.max(...celdas.map(([, valor]) =>
            doc.heightOfString(String(valor || '-'), { width: ancho - ETIQUETA - PAD })));
        return { celdas, ancho, alto: alto + 4 };
    });
    const total = medidas.reduce((s, m) => s + m.alto, 0) + PAD * 2 - 2;

    y = _conEspacio(doc, y, total);
    doc.strokeColor(A4.colorBorde).lineWidth(A4.bordeAncho)
        .rect(A4.margin, y, A4.pageWidth, total).stroke();

    let yFila = y + PAD;
    medidas.forEach(({ celdas, ancho, alto }) => {
        celdas.forEach(([etiqueta, valor], i) => {
            const x = A4.margin + PAD + i * ancho;
            doc.font('Helvetica-Bold').text(etiqueta, x, yFila, { width: ETIQUETA });
            doc.font('Helvetica').text(String(valor || '-'), x + ETIQUETA, yFila, { width: ancho - ETIQUETA - PAD });
        });
        yFila += alto;
    });
    return y + total + 6;
}

// Mercadería. Si no cabe en la hoja sigue en la siguiente, repitiendo el encabezado.
function _tablaA4(doc, A4, items, y) {
    const X = A4.margin;
    const cols = {
        cant: { x: X + 4,   w: 70 },
        cod:  { x: X + 84,  w: 95 },
        desc: { x: X + 187, w: A4.pageWidth - 191 },
    };
    const encabezado = () => {
        doc.rect(X, y, A4.pageWidth, A4.headerH).fillAndStroke(A4.colorGrisMedio, A4.colorGrisMedio);
        doc.fillColor('black').font('Helvetica-Bold').fontSize(A4.fontNormal);
        doc.text('Cantidad',    cols.cant.x, y + 6, { width: cols.cant.w, align: 'right' });
        doc.text('Código',      cols.cod.x,  y + 6, { width: cols.cod.w });
        doc.text('Descripción', cols.desc.x, y + 6, { width: cols.desc.w });
        doc.font('Helvetica');
        y += A4.headerH;
    };

    y = _conEspacio(doc, y, A4.headerH + 30);
    encabezado();

    items.forEach((item, i) => {
        const celdas = [
            [cantidadLegible(item.cantidad), cols.cant, 'right'],
            [_codigo(item),                  cols.cod,  'left'],
            [_descripcion(item),             cols.desc, 'left'],
        ];
        const alto = Math.max(16, ...celdas.map(([t, c]) => doc.heightOfString(t, { width: c.w }) + 6));
        if (y + alto > _fondo(doc)) {
            y = _conEspacio(doc, y, alto);
            encabezado();
        }
        doc.lineWidth(A4.bordeAncho).rect(X, y, A4.pageWidth, alto)
            .fillAndStroke(i % 2 === 0 ? A4.colorGrisClaro : 'white', A4.colorLineaTabla);
        doc.fillColor('black');
        celdas.forEach(([t, c, align]) => doc.text(t, c.x, y + 4, { width: c.w, align }));
        y += alto;
    });
    return y;
}

// La información adicional la dibuja el formato (igual que en la factura); aquí solo
// se reparte en hojas: un campo puede tener 300 caracteres y puede haber quince.
function _infoAdicionalA4(doc, formato, campos, y) {
    const TITULO_H = 15;                                 // el título va encima del recuadro
    const altoCampo = (campo) => {
        const { nombre, valor } = parsearCampoAdicional(campo);
        doc.fontSize(formato.A4.fontMedium).font('Helvetica-Bold');
        return Math.max(doc.heightOfString(String(nombre), { width: 88 }),
                        doc.heightOfString(String(valor), { width: formato.A4.leftFooterW - 103 }),
                        formato.A4.rowH);
    };

    let grupo = [], alto = 0;
    const cerrarGrupo = () => {
        if (grupo.length) y = formato.dibujarInfoAdicional(doc, grupo, y + TITULO_H);
        grupo = []; alto = 0;
    };
    campos.forEach(campo => {
        const h = altoCampo(campo);
        if (y + TITULO_H + alto + h + 12 > _fondo(doc)) {
            cerrarGrupo();
            doc.addPage();
            y = doc.page.margins.top;
        }
        grupo.push(campo);
        alto += h;
    });
    cerrarGrupo();
    return y;
}

// ── Tickets (80 y 58 mm) ───────────────────────────────────────────────────────
async function _dibujarTicket(doc, formato, D, p) {
    const { info } = p;
    const ancho    = D.pageWidth - D.margin * 2;
    const ETIQUETA = Math.round(ancho * 0.32);

    let y = await formato.dibujarCabecera(doc, p.infoTrib, TITULO, p.cabecera, p.estadoFactura, p.fechaAuth, p.emisor);

    const linea = () => {
        doc.fontSize(D.fontSmall).font('Helvetica').fillColor('#999999')
            .text(D.separador, D.margin, y, { width: ancho, lineBreak: false });
        doc.fillColor('black');
        y += D.rowH - 2;
    };
    const dato = (etiqueta, valor) => {
        const texto = String(valor || '-');
        doc.fontSize(D.fontNormal).font('Helvetica-Bold').text(etiqueta, D.margin, y, { width: ETIQUETA });
        doc.font('Helvetica').text(texto, D.margin + ETIQUETA, y, { width: ancho - ETIQUETA });
        y += doc.heightOfString(texto, { width: ancho - ETIQUETA }) + D.lineGap;
    };

    dato('Transportista:', info.razonSocialTransportista);
    dato('ID:',            info.rucTransportista);
    dato('Placa:',         info.placa);
    dato('Partida:',       info.dirPartida);
    dato('Inicio:',        info.fechaIniTransporte);
    dato('Fin:',           info.fechaFinTransporte);
    linea();

    p.destinatarios.forEach(d => {
        dato('Destinatario:', d.razonSocialDestinatario);
        dato('ID:',           d.identificacionDestinatario);
        if (d.codEstabDestino)   dato('Establec.:',  d.codEstabDestino);
        dato('Llegada:',      d.dirDestinatario);
        dato('Motivo:',       d.motivoTraslado);
        if (d.ruta)              dato('Ruta:',       d.ruta);
        if (d.docAduaneroUnico)  dato('Doc. aduan.:', d.docAduaneroUnico);
        if (d.numDocSustento) {
            dato('Comprobante:', _sustento(d));
            dato('Emitido:',     d.fechaEmisionDocSustento);
        }
        if (d.numAutDocSustento) dato('Autoriz.:',   d.numAutDocSustento);
        linea();

        // Mercadería: cantidad y, al lado, descripción con su código
        const CANT = Math.round(ancho * 0.22);
        const xDesc = D.margin + CANT + 4;
        const wDesc = ancho - CANT - 4;
        doc.fontSize(D.fontNormal).font('Helvetica-Bold').text('CANT', D.margin, y, { width: CANT });
        doc.text('DESCRIPCIÓN', xDesc, y, { width: wDesc });
        y += D.rowH;
        toArray(d.detalles?.detalle).forEach(item => {
            const cant  = cantidadLegible(item.cantidad);
            const texto = [_descripcion(item), _codigo(item) && `Cód.: ${_codigo(item)}`].filter(Boolean).join('\n');
            doc.font('Helvetica-Bold').text(cant, D.margin, y, { width: CANT });
            const altoCant = doc.heightOfString(cant, { width: CANT });
            doc.font('Helvetica').text(texto, xDesc, y, { width: wDesc });
            y += Math.max(altoCant, doc.heightOfString(texto, { width: wDesc })) + D.lineGap + 2;
        });
        linea();
    });

    if (p.infoAdc.length) y -= D.rowH - 2;               // el bloque trae su propia línea
    y = formato.dibujarInfoAdicional(doc, p.infoAdc, y);
    return formato.dibujarPieFinal(doc, y);
}

module.exports = { renderGuiaRemision, cantidadLegible };
