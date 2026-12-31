// services/ride/formatos/a4.js
//
// Layout A4 para todos los comprobantes electrónicos SRI Ecuador.
// Define las dimensiones, posiciones y funciones de dibujo compartidas.
// Los comprobantes específicos llaman a estas funciones pasando sus datos.

'use strict';

const QRCode = require('qrcode');
const bwipjs = require('bwip-js');
const {
    fmtNum,
    fmtMoney,
    toArray,
    FORMAS_PAGO,
    calcularImpuestos,
    tarifasVisibles,
    parsearCampoAdicional,
    getAmbiente,
    getUrlConsulta,
    marcaKipu,
    URL_MARCA,
    logoDelEmisor,
    dibujarLogo,
    cabeEnHoja,
    conEspacio,
} = require('../helpers');

// ── Dimensiones A4 ─────────────────────────────────────────────────────────────
const A4 = {
    margin:       30,
    pageWidth:    535,

    // Columnas cabecera
    leftColW:     220,
    get rightColX()  { return this.margin + this.leftColW + 10; },
    get rightColW()  { return this.pageWidth - this.leftColW - 10; },

    // Columnas pie
    leftFooterW:  300,
    get rightFtrX()  { return this.margin + this.leftFooterW + 10; },
    get rightFtrW()  { return this.pageWidth - this.leftFooterW - 10; },

    // Alturas estándar
    rowH:         14,
    headerH:      18,

    // Fuentes
    fontNormal:   7,
    fontMedium:   8,
    fontLarge:    9,
    fontTitle:    11,

    // Borde de los recuadros (cabecera, cliente, información adicional, pie):
    // el mismo en todo el A4. Se fija antes de cada recuadro con _borde(),
    // porque pdfkit arrastra el último color y grosor usados (antes un gris
    // de otro dibujo quedaba pegado y unos recuadros salían grises y otros no).
    colorBorde:   '#000000',
    bordeAncho:   1,
    // Líneas entre filas de las tablas (ítems, totales, forma de pago): gris claro
    colorLineaTabla: '#cccccc',

    // Colores
    colorGrisClaro:  '#f5f5f5',
    colorGrisMedio:  '#e0e0e0',
    colorGrisOscuro: '#d0d0d0',
    colorTextoGris:  '#555555',

    // Columnas tabla de ítems
    get cols() {
        return {
            cod:   { x: this.margin + 2,   w: 60  },
            cant:  { x: this.margin + 64,  w: 28  },
            desc:  { x: this.margin + 94,  w: 210 },
            pu:    { x: this.margin + 306, w: 65  },
            dsc:   { x: this.margin + 373, w: 55  },
            total: { x: this.margin + 430, w: 105 },
        };
    },
};

// Borde estándar de los recuadros del A4 (ver A4.colorBorde)
function _borde(doc) {
    return doc.strokeColor(A4.colorBorde).lineWidth(A4.bordeAncho);
}

// Línea de las filas de las tablas: gris claro, mismo grosor que los recuadros
function _lineaTabla(doc) {
    return doc.strokeColor(A4.colorLineaTabla).lineWidth(A4.bordeAncho);
}

// ── CABECERA ───────────────────────────────────────────────────────────────────
// Dibuja la cabecera completa del RIDE:
// Izquierda: datos del emisor, centrados en el recuadro (con logo de la empresa:
//            el logo arriba y los datos debajo)
// Derecha:   tipo comprobante + número + clave acceso + QR + código barras
//
// Parámetros:
//   doc             — instancia PDFDocument
//   infoTrib         — objeto infoTributaria del XML
//   labelTipo        — ej: "F A C T U R A"
//   datosExtra       — { dirEstablecimiento, obligadoContabilidad, contribuyenteEspecial }
//   estadoFactura    — 'FIRMADO' | 'AUTORIZADO'
//   fechaAuth        — string fecha/hora autorización SRI
//   emisor           — objeto emisor del backend (contribuyente_especial, logo)
//
// Retorna el Y donde termina la cabecera.
async function dibujarCabecera(doc, infoTrib, labelTipo, datosExtra, estadoFactura, fechaAuth, emisor) {
    const { margin, leftColW, rightColX, rightColW } = A4;
    const startY = 30;

    // ══ Calcular altura dinámica de la columna izquierda ═══════════════════
    // Base: logo(60) + razón social(~14) + nombre comercial(~12) + dir matriz(~22)
    //       + dir estab(~22) + obligado(12) + contrib especial(12) + padding
    let extraH = 0;
    if (infoTrib.agenteRetencion)    extraH += 12;
    if (infoTrib.contribuyenteRimpe) extraH += 12;
    const cabeceraH = 178 + extraH;

    // ── Columna izquierda ──────────────────────────────────────────────────
    _borde(doc);
    doc.rect(margin, startY, leftColW, cabeceraH).stroke();

    // Posición vertical de los datos del emisor. Las medidas de abajo son las de
    // siempre (pensadas con 60 de logo arriba: la razón social en 66). Sin logo,
    // el bloque (de la razón social al final de las leyendas) se centra en el
    // recuadro; con logo (cualquier plan), el logo va arriba, centrado en su
    // espacio, y los datos debajo.
    const logo      = logoDelEmisor(emisor);
    const tieneLogo = dibujarLogo(doc, logo, margin + 5, startY + 6, leftColW - 10, 54) > 0;
    const altoContenido = (172 + extraH) - 66;
    const arriba        = tieneLogo ? 66 : Math.round((cabeceraH - altoContenido) / 2);
    const y = (medida) => startY + arriba + (medida - 66);

    // Razón social
    doc.fontSize(A4.fontLarge).font('Helvetica-Bold')
        .text(
            infoTrib.razonSocial,
            margin + 5, y(66),
            { width: leftColW - 10, align: 'center' }
        );

    // Nombre comercial
    if (infoTrib.nombreComercial && infoTrib.nombreComercial !== infoTrib.razonSocial) {
        doc.fontSize(A4.fontNormal).font('Helvetica').fillColor(A4.colorTextoGris)
            .text(
                infoTrib.nombreComercial,
                margin + 5, y(80),
                { width: leftColW - 10, align: 'center' }
            );
        doc.fillColor('black');
    }

    // Dirección matriz
    _labelValor(doc, 'Dirección Matriz:', infoTrib.dirMatriz, margin + 5, y(95), leftColW - 10);

    // Dirección establecimiento
    _labelValor(doc,
        'Dirección Establecimiento:',
        datosExtra.dirEstablecimiento || infoTrib.dirMatriz,
        margin + 5, y(118), leftColW - 10
    );

    // Etiqueta + valor en una fila: todos los valores en una misma columna,
    // alineados a la izquierda, justo después de la etiqueta más larga que se muestre
    const ETQ_OBLIGADO = 'Obligado a llevar contabilidad:';
    const ETQ_ESPECIAL = 'Contribuyente Especial Nro:';
    const ETQ_AGENTE   = 'Agente de Retención Resolución No:';
    doc.fontSize(A4.fontNormal).font('Helvetica-Bold');
    const etiquetas = [ETQ_OBLIGADO, ETQ_ESPECIAL, ...(infoTrib.agenteRetencion ? [ETQ_AGENTE] : [])];
    const xValor    = margin + 5 + Math.max(...etiquetas.map(t => doc.widthOfString(t))) + 5;
    const anchoValor = margin + leftColW - 5 - xValor;
    const filaValor = (etiqueta, valor, yFila) => {
        doc.font('Helvetica-Bold').text(etiqueta, margin + 5, yFila);
        doc.font('Helvetica').text(String(valor), xValor, yFila, { width: anchoValor });
    };

    // Obligado a contabilidad
    filaValor(ETQ_OBLIGADO, datosExtra.obligadoContabilidad || 'NO', y(148));

    // Contribuyente especial
    const contribEsp = datosExtra.contribuyenteEspecial ||
                       (emisor && emisor.contribuyente_especial) || '-';
    filaValor(ETQ_ESPECIAL, contribEsp, y(160));

    // ── Leyendas SRI — Ficha Técnica v2.34 ─────────────────────────────────
    let yLeyenda = y(172);

    if (infoTrib.agenteRetencion) {
        filaValor(ETQ_AGENTE, infoTrib.agenteRetencion, yLeyenda);
        yLeyenda += 12;
    }

    if (infoTrib.contribuyenteRimpe) {
        doc.font('Helvetica-Bold').fillColor('#333333')
            .text(infoTrib.contribuyenteRimpe, margin + 5, yLeyenda, {
                width: leftColW - 10,
            });
        doc.fillColor('black');
        yLeyenda += 12;
    }

    // ── Columna derecha ────────────────────────────────────────────────────
    _borde(doc);
    doc.rect(rightColX, startY, rightColW, cabeceraH).stroke();

    // RUC
    doc.fontSize(A4.fontMedium).font('Helvetica-Bold')
        .text('R.U.C.:', rightColX + 5, startY + 8);
    doc.font('Helvetica').text(infoTrib.ruc, rightColX + 42, startY + 8);

    // Tipo de comprobante
    doc.fontSize(A4.fontTitle).font('Helvetica-Bold')
        .text(labelTipo, rightColX, startY + 26, { width: rightColW, align: 'center' });

    // Número secuencial
    doc.fontSize(A4.fontMedium).font('Helvetica-Bold')
        .text('No.', rightColX + 5, startY + 44);
    doc.font('Helvetica')
        .text(
            `${infoTrib.estab}-${infoTrib.ptoEmi}-${infoTrib.secuencial}`,
            rightColX + 22, startY + 44
        );

    // Separador
    _borde(doc);
    doc.moveTo(rightColX, startY + 57)
        .lineTo(rightColX + rightColW, startY + 57)
        .stroke();

    // Número de autorización
    doc.fontSize(A4.fontNormal).font('Helvetica-Bold')
        .text('NÚMERO DE AUTORIZACIÓN', rightColX + 5, startY + 61);
    doc.font('Helvetica')
        .text(
            String(infoTrib.claveAcceso).trim(),
            rightColX + 5, startY + 71,
            { width: rightColW - 68, lineBreak: true }
        );

    // Fecha y hora de autorización
    doc.font('Helvetica-Bold')
        .text('FECHA Y HORA DE AUTORIZACIÓN:', rightColX + 5, startY + 91);
    if (estadoFactura === 'AUTORIZADO' && fechaAuth) {
        doc.font('Helvetica').fillColor('black')
            .text(String(fechaAuth), rightColX + 5, startY + 101);
    } else {
        doc.font('Helvetica-Bold').fillColor('#cc0000')
            .text('PENDIENTE DE AUTORIZACIÓN', rightColX + 5, startY + 101);
    }
    doc.fillColor('black');

    // Ambiente y tipo emisión
    doc.fontSize(A4.fontNormal).font('Helvetica-Bold')
        .text('AMBIENTE:', rightColX + 5, startY + 114);
    doc.font('Helvetica')
        .text(getAmbiente(infoTrib.ambiente), rightColX + 52, startY + 114);

    doc.font('Helvetica-Bold').text('EMISIÓN:', rightColX + 5, startY + 124);
    doc.font('Helvetica').text('NORMAL', rightColX + 44, startY + 124);

    // QR — esquina superior derecha de la columna derecha
    try {
        const qrBuffer = await QRCode.toBuffer(
            getUrlConsulta(infoTrib.claveAcceso),
            { margin: 1, width: 65, errorCorrectionLevel: 'M' }
        );
        doc.image(qrBuffer, rightColX + rightColW - 68, startY + 57, { width: 64 });
    } catch (e) {
        console.warn('[RIDE] Error generando QR:', e.message);
    }

    // Código de barras lineal — clave de acceso
    doc.font('Helvetica-Bold').fontSize(A4.fontNormal)
        .text('CLAVE DE ACCESO:', rightColX + 5, startY + 135);
    try {
        const barcodeBuffer = await bwipjs.toBuffer({
            bcid:        'code128',
            text:        String(infoTrib.claveAcceso).trim(),
            scale:       1,
            height:      10,
            includetext: false,
        });
        doc.image(barcodeBuffer, rightColX + 5, startY + 145, {
            width:  rightColW - 10,
            height: 18,
        });
    } catch (e) {
        console.warn('[RIDE] Error generando código de barras:', e.message);
        doc.fontSize(5).font('Helvetica')
            .text(
                String(infoTrib.claveAcceso).trim(),
                rightColX + 5, startY + 145,
                { width: rightColW - 10 }
            );
    }

    // Clave en texto bajo el código de barras
    doc.fontSize(5).font('Helvetica')
        .text(
            String(infoTrib.claveAcceso).trim(),
            rightColX + 5, startY + 165,
            { width: rightColW - 10, align: 'center' }
        );

    return startY + cabeceraH + 8;
}

// ── BLOQUE DATOS COMPRADOR ─────────────────────────────────────────────────────
// Dibuja los datos del comprador/cliente.
// extraFilas: array de { label, valor } para filas adicionales según tipo de comprobante
// Retorna el Y donde termina el bloque.
function dibujarDatosComprador(doc, datos, extraFilas, currentY) {
    const { margin, pageWidth } = A4;

    // Calcular altura: 3 filas base + filas extra
    const filasBase = 3;
    const totalFilas = filasBase + (extraFilas ? extraFilas.length : 0);
    const blockH = totalFilas * 14 + 6;

    _borde(doc);
    doc.rect(margin, currentY, pageWidth, blockH).stroke();

    // Fila 1 — Razón social
    doc.fontSize(A4.fontMedium).font('Helvetica-Bold')
        .text('Razón Social / Nombres y Apellidos:', margin + 5, currentY + 5);
    doc.font('Helvetica')
        .text(datos.razonSocial || '', margin + 178, currentY + 5, { width: 220 });

    // Fila 2 — Identificación + Fecha emisión
    let y2 = currentY + 18;
    doc.font('Helvetica-Bold').text('Identificación:', margin + 5, y2);
    doc.font('Helvetica').text(datos.identificacion || '', margin + 72, y2);
    doc.font('Helvetica-Bold').text('Fecha Emisión:', margin + 220, y2);
    doc.font('Helvetica').text(datos.fechaEmision || '', margin + 295, y2);

    // Fila 3 — Dirección (si aplica)
    if (datos.direccion) {
        let y3 = currentY + 31;
        doc.font('Helvetica-Bold').text('Dirección:', margin + 5, y3);
        doc.font('Helvetica').text(datos.direccion, margin + 55, y3, { width: 350 });
    }

    // Filas extra — específicas de cada comprobante
    if (extraFilas && extraFilas.length > 0) {
        let yExtra = currentY + (datos.direccion ? 44 : 31);
        extraFilas.forEach(fila => {
            doc.font('Helvetica-Bold').text(fila.label + ':', margin + 5, yExtra);
            doc.font('Helvetica').text(String(fila.valor || '-'), margin + fila.labelW + 5, yExtra, {
                width: pageWidth - fila.labelW - 15,
            });
            yExtra += 14;
        });
    }

    return currentY + blockH + 5;
}

// ── TABLA DE ÍTEMS ─────────────────────────────────────────────────────────────
// Dibuja la tabla de productos/servicios.
// Es igual para factura, NC y liquidación de compra.
// Si no cabe en la hoja sigue en la siguiente, repitiendo el encabezado.
// Retorna el Y donde termina la tabla.
function dibujarItems(doc, detalles, currentY) {
    const { margin, pageWidth, headerH, colorGrisMedio, colorGrisClaro } = A4;
    const C = A4.cols;

    // Encabezado con fondo gris
    const encabezado = () => {
        doc.rect(margin, currentY, pageWidth, headerH)
            .fillAndStroke(colorGrisMedio, colorGrisMedio);
        doc.fillColor('black').font('Helvetica-Bold').fontSize(A4.fontNormal);
        doc.text('Cód. Principal', C.cod.x,   currentY + 6, { width: C.cod.w });
        doc.text('Cant',           C.cant.x,  currentY + 6, { width: C.cant.w,  align: 'center' });
        doc.text('Descripción',    C.desc.x,  currentY + 6, { width: C.desc.w });
        doc.text('P. Unitario',    C.pu.x,    currentY + 6, { width: C.pu.w,    align: 'right' });
        doc.text('Descuento',      C.dsc.x,   currentY + 6, { width: C.dsc.w,   align: 'right' });
        doc.text('Precio Total',   C.total.x, currentY + 6, { width: C.total.w, align: 'right' });
        currentY += headerH;
        doc.font('Helvetica').fontSize(A4.fontNormal);
    };
    const saltarSiNoCabe = (alto) => {
        if (cabeEnHoja(doc, currentY, alto)) return;
        currentY = conEspacio(doc, currentY, alto);
        encabezado();
    };
    encabezado();

    // Filas de ítems con altura dinámica según la celda más larga
    toArray(detalles).forEach((item, i) => {
        // Código — prefiere codigoPrincipal, fallback a codigoInterno
        const cod    = item.codigoPrincipal || item.codigoInterno || '';
        const codigo = cod !== 'S/C' ? cod : '';
        const cant   = parseFloat(item.cantidad || 0).toFixed(4).replace(/\.?0+$/, '') || '0';
        const rowH   = Math.max(16, ...[
            [item.descripcion || '', C.desc.w], [codigo, C.cod.w], [cant, C.cant.w],
        ].map(([texto, width]) => doc.heightOfString(texto, { width }) + 6));
        saltarSiNoCabe(rowH);

        // Filas alternadas gris/blanco
        const fillColor = i % 2 === 0 ? colorGrisClaro : 'white';
        _lineaTabla(doc);
        doc.rect(margin, currentY, pageWidth, rowH)
            .fillAndStroke(fillColor, A4.colorLineaTabla);
        doc.fillColor('black');

        doc.text(codigo, C.cod.x, currentY + 3, { width: C.cod.w });
        doc.text(cant, C.cant.x, currentY + 3, { width: C.cant.w, align: 'center' });
        doc.text(item.descripcion || '', C.desc.x, currentY + 3, { width: C.desc.w });
        doc.text(fmtNum(item.precioUnitario, 4), C.pu.x,    currentY + 3, { width: C.pu.w,    align: 'right' });
        doc.text(fmtNum(item.descuento),         C.dsc.x,   currentY + 3, { width: C.dsc.w,   align: 'right' });
        doc.text(fmtNum(item.precioTotalSinImpuesto), C.total.x, currentY + 3, { width: C.total.w, align: 'right' });

        // Detalles adicionales del ítem si existen
        const detsAdc = toArray(item.detallesAdicionales?.detAdicional);
        if (detsAdc.length > 0) {
            currentY += rowH;
            detsAdc.forEach(det => {
                const nombre = det['@_nombre'] || det['@nombre'] || '';
                const valor  = det['@_valor']  || det['@valor']  || '';
                const texto  = `  ${nombre}: ${valor}`;
                const width  = C.desc.w + C.pu.w + C.dsc.w + C.total.w;
                const alto   = Math.max(10, doc.fontSize(6).heightOfString(texto, { width }) + 3);
                saltarSiNoCabe(alto);
                doc.fontSize(6).fillColor('#666666')
                    .text(texto, C.desc.x, currentY + 2, { width });
                doc.fillColor('black').fontSize(A4.fontNormal);
                currentY += alto;
            });
            return; // ya sumamos currentY
        }

        currentY += rowH;
    });

    return currentY;
}

// ── BLOQUE DE TOTALES ──────────────────────────────────────────────────────────
// Filas del bloque de totales: [etiqueta, valor, destacada].
// Siempre muestra todas las filas del desglose, incluso cuando el valor es $0.00.
// Esto es requerido por normativa SRI.
function _filasTotales(totalConImpuestos, resumen, labelTotal) {
    const imp = calcularImpuestos(totalConImpuestos);
    // Por tarifa — siempre 15%, 5% y 0%, más las otras que traiga
    const tarifas = tarifasVisibles(imp);
    return [
        ...tarifas.map(t => [`SUBTOTAL ${t}%`, imp.porTarifa[t]?.base]),
        ['SUBTOTAL IVA 0%',        imp.porTarifa['0']?.base],
        ['SUBTOTAL NO OBJETO IVA', imp.noObjetoIVA],
        ['SUBTOTAL EXENTO IVA',    imp.exentoIVA],
        ['SUBTOTAL SIN IMPUESTOS', resumen.totalSinImpuestos],
        ['DESCUENTO',              resumen.totalDescuento],
        ['ICE',                    imp.totalICE],
        ...tarifas.map(t => [`IVA ${t}%`, imp.porTarifa[t]?.valor]),
        ['IRBPNR',                 imp.totalIRBPNR],
        ['PROPINA',                resumen.propina],
        [labelTotal,               resumen.importeTotal, true],
        ...(resumen.importeTotalSinSubsidio ? [
            ['VALOR TOTAL SIN SUBSIDIO', resumen.importeTotalSinSubsidio, true],
            ['AHORRO POR SUBSIDIO',      resumen.ahorroSubsidio],
        ] : []),
    ];
}

// Dibuja el bloque de totales en la columna derecha del pie. Retorna el Y final.
function dibujarTotales(doc, totalConImpuestos, resumen, labelTotal, currentY) {
    const { rightFtrX, rightFtrW, rowH, colorGrisOscuro } = A4;

    const drawRow = (label, val, y, destacada) => {
        const bgColor = destacada ? colorGrisOscuro : 'white';
        _lineaTabla(doc);
        doc.rect(rightFtrX, y, rightFtrW, rowH).fillAndStroke(bgColor, A4.colorLineaTabla);
        doc.fillColor('black');
        const labelW = rightFtrW - 62;
        doc.font(destacada ? 'Helvetica-Bold' : 'Helvetica').fontSize(A4.fontNormal)
            .text(label, rightFtrX + 4, y + 4, { width: labelW });
        doc.text(fmtNum(val), rightFtrX + labelW + 2, y + 4, { width: 56, align: 'right' });
        doc.fillColor('black');
    };

    let ty = currentY;

    _filasTotales(totalConImpuestos, resumen, labelTotal).forEach(([label, val, destacada]) => {
        drawRow(label, val || 0, ty, destacada);
        ty += rowH;
    });

    return ty;
}

// ── INFORMACIÓN ADICIONAL ──────────────────────────────────────────────────────
// Dibuja la tabla de campos adicionales en la columna izquierda del pie.
// Todos los campos se renderizan igual — sin filtrar ni tratar diferente ninguno.
// Si el texto es largo, se ajusta (wrap) dentro del ancho disponible.
// Si los campos no caben en la hoja, siguen en otra con su propio recuadro.
// Retorna el Y donde termina el bloque.
const INFO_ETIQUETA_W = 88;
const INFO_VALOR_W    = A4.leftFooterW - INFO_ETIQUETA_W - 15;
const TITULO_INFO_H   = 15;   // el título va encima del recuadro

function dibujarInfoAdicional(doc, camposAdicionales, currentY) {
    let grupo = [], alto = 8;                            // 8 = padding top + bottom
    _medirInfoAdicional(doc, camposAdicionales).forEach(campo => {
        if (!cabeEnHoja(doc, currentY, alto + campo.alto)) {
            if (grupo.length) _recuadroInfoAdicional(doc, grupo, currentY);
            doc.addPage();
            currentY = doc.page.margins.top + TITULO_INFO_H;
            grupo = []; alto = 8;
        }
        grupo.push(campo);
        alto += campo.alto;
    });
    return grupo.length ? _recuadroInfoAdicional(doc, grupo, currentY) : currentY;
}

// Campos con el alto que ocupa cada uno (puede ser multi-línea)
function _medirInfoAdicional(doc, camposAdicionales) {
    doc.fontSize(A4.fontMedium).font('Helvetica-Bold');
    return toArray(camposAdicionales).map(parsearCampoAdicional)
        .filter(c => c.nombre)
        .map(c => ({
            ...c,
            alto: Math.max(
                doc.heightOfString(String(c.nombre), { width: INFO_ETIQUETA_W }),
                doc.heightOfString(String(c.valor),  { width: INFO_VALOR_W }),
                A4.rowH),
        }));
}

function _recuadroInfoAdicional(doc, campos, currentY) {
    const { margin, leftFooterW } = A4;
    const labelW = INFO_ETIQUETA_W;
    const valorW = INFO_VALOR_W;

    // Header
    doc.fontSize(A4.fontMedium).font('Helvetica-Bold')
        .text('Información Adicional', margin, currentY - 13);

    const totalH = campos.reduce((s, c) => s + c.alto, 0) + 8; // padding top + bottom

    // Recuadro
    _borde(doc);
    doc.rect(margin, currentY, leftFooterW, totalH).stroke();

    // Campos
    let innerY = currentY + 4;
    campos.forEach(campo => {
        doc.fontSize(A4.fontNormal).font('Helvetica-Bold')
            .text(String(campo.nombre), margin + 5, innerY, { width: labelW });
        doc.font('Helvetica')
            .text(String(campo.valor), margin + labelW + 10, innerY, { width: valorW });
        innerY += campo.alto;
    });

    return currentY + totalH + 4;
}

// ── FORMAS DE PAGO ─────────────────────────────────────────────────────────────
// Solo aplica para Factura y Liquidación de Compra.
// NC y ND no tienen formas de pago en el RIDE.
// Retorna el Y donde termina el bloque.
function dibujarFormasPago(doc, pagosArr, currentY) {
    const { margin, leftFooterW, rowH, headerH, colorGrisMedio } = A4;
    const pagos = toArray(pagosArr);
    if (pagos.length === 0) return currentY;
    currentY = conEspacio(doc, currentY, _altoFormasPago(pagos));

    doc.fontSize(A4.fontMedium).font('Helvetica-Bold')
        .text('Forma de Pago', margin, currentY + 4);
    currentY += 16;

    // Encabezado
    doc.rect(margin, currentY, leftFooterW, headerH)
        .fillAndStroke(colorGrisMedio, colorGrisMedio);
    doc.fillColor('black').fontSize(A4.fontNormal).font('Helvetica-Bold');
    doc.text('Forma de Pago', margin + 5,                currentY + 6, { width: leftFooterW - 72 });
    doc.text('Valor',         margin + leftFooterW - 65, currentY + 6, { width: 60, align: 'right' });
    currentY += headerH;

    // Filas
    pagos.forEach(pago => {
        _lineaTabla(doc);
        doc.rect(margin, currentY, leftFooterW, rowH).stroke();
        const desc = FORMAS_PAGO[pago.formaPago] || pago.formaPago || '-';
        doc.fontSize(A4.fontNormal).font('Helvetica')
            .text(desc, margin + 5, currentY + 4, { width: leftFooterW - 72 });
        doc.text(fmtMoney(pago.total), margin + leftFooterW - 65, currentY + 4, { width: 60, align: 'right' });
        currentY += rowH;
    });

    return currentY + 4;
}

const _altoFormasPago = (pagos) => pagos.length ? 16 + A4.headerH + pagos.length * A4.rowH + 4 : 0;

// ── PIE A DOS COLUMNAS ─────────────────────────────────────────────────────────
// Izquierda: información adicional y formas de pago. Derecha: totales. Va entero en la
// hoja donde caiga: si no cabe en lo que queda, pasa completo a la siguiente. Solo si la
// izquierda es más larga que una hoja se reparte en varias.
// Retorna el Y donde termina.
function dibujarPieColumnas(doc, p, currentY) {
    const altoInfo = _medirInfoAdicional(doc, p.infoAdc).reduce((s, c) => s + c.alto, 0);
    const altoIzq  = (altoInfo ? altoInfo + 12 : 0) + _altoFormasPago(toArray(p.pagos));
    const altoDer  = _filasTotales(p.impuestos, p.resumen, p.labelTotal).length * A4.rowH;

    let yPie = currentY + 15;
    if (!cabeEnHoja(doc, yPie, Math.max(altoIzq, altoDer))) {
        doc.addPage();
        yPie = doc.page.margins.top + TITULO_INFO_H;
    }
    const izquierda = () => {
        const y = dibujarInfoAdicional(doc, p.infoAdc, yPie);
        return p.pagos ? dibujarFormasPago(doc, p.pagos, y) : y;
    };
    const derecha = () => dibujarTotales(doc, p.impuestos, p.resumen, p.labelTotal, yPie);

    if (cabeEnHoja(doc, yPie, altoIzq)) return Math.max(yPie, izquierda(), derecha());
    derecha();               // antes de que la izquierda cambie de hoja
    return izquierda();
}

// ── HELPER PRIVADO — label + valor en dos líneas ───────────────────────────────
function _labelValor(doc, label, valor, x, y, width) {
    doc.fontSize(A4.fontNormal).font('Helvetica-Bold').text(label, x, y);
    const labelH = doc.heightOfString(label, { width });
    doc.font('Helvetica').text(valor || '-', x, y + labelH, { width });
}

// ── PIE FINAL ──────────────────────────────────────────────────────────────────
// En A4 solo el plan gratis lleva marca (antes el A4 no llevaba ninguna).
function dibujarPieFinal(doc, currentY, emisor) {
    if (marcaKipu(emisor) !== 'GRATIS') return currentY;
    let y = currentY + 16;
    if (y > doc.page.height - doc.page.margins.bottom - 12) {
        doc.addPage();
        y = doc.page.margins.top;
    }
    doc.fontSize(7.5).font('Helvetica').fillColor('#888888')
        .text('Facturado con Kipu · Factura electrónica gratis en kipu.ec', A4.margin, y,
              { width: A4.pageWidth, align: 'center', link: URL_MARCA });
    doc.fillColor('black');
    return y + 12;
}

// ── EXPORTS ────────────────────────────────────────────────────────────────────
module.exports = {
    A4,
    dibujarCabecera,
    dibujarDatosComprador,
    dibujarItems,
    dibujarTotales,
    dibujarInfoAdicional,
    dibujarFormasPago,
    dibujarPieColumnas,
    dibujarPieFinal,
};