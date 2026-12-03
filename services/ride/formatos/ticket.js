// services/ride/formatos/ticket.js
//
// Dibujo común de los tickets de impresora térmica (80 mm y 58 mm). Cada formato
// (t80.js, t58.js) pasa sus medidas y lo poco que cambia (textos abreviados,
// espacios, tamaño del QR…); crearFormatoTicket devuelve las mismas funciones que
// antes tenía cada archivo. Formato vertical, sin columnas, todo en una sola columna.

'use strict';

const QRCode = require('qrcode');
const {
    fmtNum,
    fmtMoney,
    toArray,
    FORMAS_PAGO,
    calcularImpuestos,
    tarifasVisibles,
    lineasDireccion,
    parsearCampoAdicional,
    getAmbiente,
    getUrlConsulta,
    marcaKipu,
    logoDelEmisor,
    dibujarLogo,
    altoDelLogo,
} = require('../helpers');

/**
 * D: medidas del papel (T80 / T58).
 * c: lo que cambia entre formatos (ver t80.js y t58.js).
 */
function crearFormatoTicket(D, c) {
    const ancho = () => D.pageWidth - D.margin * 2;

    // Línea separadora punteada
    function sep(doc, y) {
        doc.fontSize(D.fontSmall).font('Helvetica').fillColor('#999999')
            .text(D.separador, D.margin, y, { width: ancho() });
        doc.fillColor('black');
    }

    // Fila label + valor en la misma línea
    function fila(doc, label, valor, y, opts = {}) {
        const { bold = false, align = 'right' } = opts;
        const w      = ancho();
        const labelW = opts.labelW || Math.floor(w * c.fila);
        const valorW = w - labelW;
        doc.fontSize(D.fontNormal).font(bold ? 'Helvetica-Bold' : 'Helvetica')
            .text(label, D.margin, y, { width: labelW });
        doc.text(String(valor || '-'), D.margin + labelW, y, { width: valorW, align });
    }

    // Texto centrado
    function centrado(doc, texto, y, opts = {}) {
        const { fontSize = D.fontNormal, bold = false } = opts;
        doc.fontSize(fontSize).font(bold ? 'Helvetica-Bold' : 'Helvetica')
            .text(texto, D.margin, y, { width: ancho(), align: 'center' });
    }

    // Altura de texto
    function textoH(doc, texto, width, fontSize = D.fontNormal) {
        doc.fontSize(fontSize);
        return doc.heightOfString(texto, { width }) + D.lineGap;
    }

    // ── CABECERA ───────────────────────────────────────────────────────────────
    async function dibujarCabecera(doc, infoTrib, labelTipo, datosExtra, estadoFactura, fechaAuth, emisor) {
        const w = ancho();
        let y   = c.cabecera.yInicio;

        // Logo de la empresa (llega en blanco y negro para la térmica), centrado arriba
        const logo     = logoDelEmisor(emisor);
        const altoLogo = altoDelLogo(doc, logo, w, D.logoAltoMax);
        if (altoLogo > 0 && dibujarLogo(doc, logo, D.margin, y, w, altoLogo) > 0) {
            y += altoLogo + c.cabecera.espacioLogo;
        }

        // Razón social
        doc.fontSize(D.fontLarge).font('Helvetica-Bold')
            .text(infoTrib.razonSocial, D.margin, y, { width: w, align: 'center' });
        y += textoH(doc, infoTrib.razonSocial, w, D.fontLarge);

        // Nombre comercial
        if (infoTrib.nombreComercial && infoTrib.nombreComercial !== infoTrib.razonSocial) {
            doc.fontSize(c.cabecera.fuenteNombreComercial).font('Helvetica').fillColor('#555555')
                .text(infoTrib.nombreComercial, D.margin, y, { width: w, align: 'center' });
            doc.fillColor('black');
            y += textoH(doc, infoTrib.nombreComercial, w, c.cabecera.fuenteNombreComercial);
        }

        // RUC
        centrado(doc, `RUC: ${infoTrib.ruc}`, y, { bold: true }); y += D.rowH;

        // Direcciones (Anexo 2): matriz y, si es otra, la del establecimiento
        lineasDireccion(infoTrib, datosExtra).forEach(linea => {
            doc.fontSize(D.fontSmall).font('Helvetica').fillColor('#555555')
                .text(linea, D.margin, y, { width: w, align: 'center' });
            doc.fillColor('black');
            y += textoH(doc, linea, w, D.fontSmall);
        });

        // Leyendas del SRI (Ficha Técnica v2.34); en 58 mm, abreviadas
        const pasoLeyenda = D.rowH - c.cabecera.restaLeyenda;
        if (datosExtra.contribuyenteEspecial) {
            centrado(doc, `${c.textos.contribuyenteEspecial}: ${datosExtra.contribuyenteEspecial}`, y, { fontSize: D.fontSmall });
            y += pasoLeyenda;
        }

        centrado(doc, `${c.textos.obligado}: ${datosExtra.obligadoContabilidad || 'NO'}`, y, { fontSize: D.fontSmall });
        y += pasoLeyenda;

        if (infoTrib.agenteRetencion) {
            centrado(doc, `Agente de Ret. Res. No: ${infoTrib.agenteRetencion}`, y, { fontSize: D.fontSmall });
            y += pasoLeyenda;
        }
        if (infoTrib.contribuyenteRimpe) {
            centrado(doc, infoTrib.contribuyenteRimpe, y, { fontSize: D.fontSmall, bold: true });
            y += pasoLeyenda;
        }

        sep(doc, y); y += D.rowH;

        // Tipo de comprobante
        centrado(doc, labelTipo, y, { fontSize: D.fontTitle, bold: true }); y += D.rowH + 2;

        // Número
        centrado(doc, `${infoTrib.estab}-${infoTrib.ptoEmi}-${infoTrib.secuencial}`, y, { bold: true });
        y += D.rowH;

        sep(doc, y); y += D.rowH;

        // Estado autorización
        if (estadoFactura === 'AUTORIZADO' && fechaAuth) {
            doc.fontSize(D.fontSmall).font('Helvetica')
                .text(`Autorizado: ${fechaAuth}`, D.margin, y, { width: w, align: 'center' });
        } else {
            doc.fontSize(D.fontSmall).font('Helvetica-Bold').fillColor('#cc0000')
                .text('PENDIENTE DE AUTORIZACIÓN', D.margin, y, { width: w, align: 'center' });
            doc.fillColor('black');
        }
        y += D.rowH;

        // Ambiente
        doc.fontSize(D.fontSmall).font('Helvetica').fillColor('#777777')
            .text(`Ambiente: ${getAmbiente(infoTrib.ambiente)} · Emisión: NORMAL`, D.margin, y, { width: w, align: 'center' });
        doc.fillColor('black');
        y += D.rowH;

        // Clave de acceso
        sep(doc, y); y += D.rowH - 2;
        doc.fontSize(D.fontSmall).font('Helvetica-Bold')
            .text('Clave de Acceso:', D.margin, y, { width: w });
        y += D.rowH - 2;
        doc.fontSize(c.cabecera.fuenteClave).font('Helvetica')
            .text(String(infoTrib.claveAcceso).trim(), D.margin, y, { width: w, align: 'center' });
        y += D.rowH;

        // QR pequeño centrado (en 58 mm, solo si está autorizado)
        if (!c.qr.soloAutorizado || estadoFactura === 'AUTORIZADO') {
            try {
                const qrBuffer = await QRCode.toBuffer(
                    getUrlConsulta(infoTrib.claveAcceso),
                    { margin: 1, width: c.qr.ancho, errorCorrectionLevel: c.qr.correccion }
                );
                doc.image(qrBuffer, D.pageWidth / 2 - c.qr.ancho / 2, y, { width: c.qr.ancho });
                y += c.qr.alto;
            } catch (e) {
                console.warn(`[RIDE ${c.nombre}] Error QR:`, e.message);
            }
        }

        sep(doc, y); y += D.rowH;
        return y;
    }

    // ── DATOS COMPRADOR ────────────────────────────────────────────────────────
    function dibujarDatosComprador(doc, datos, extraFilas, currentY) {
        const w = ancho();
        let y   = currentY;
        const e = c.comprador;

        fila(doc, 'Cliente:', datos.razonSocial || '', y, { bold: false, labelW: e.cliente }); y += D.rowH;
        fila(doc, 'ID:',      datos.identificacion || '', y, { labelW: e.id });                 y += D.rowH;
        fila(doc, 'Fecha:',   datos.fechaEmision || '', y, { labelW: e.fecha });                y += D.rowH;

        if (datos.direccion) {
            doc.fontSize(D.fontSmall).font('Helvetica').fillColor('#555555')
                .text(`Dir: ${datos.direccion}`, D.margin, y, { width: w });
            doc.fillColor('black');
            y += textoH(doc, datos.direccion, w, D.fontSmall);
        }

        if (extraFilas && extraFilas.length > 0) {
            extraFilas.forEach(ef => {
                fila(doc, ef.label + ':', ef.valor, y, { labelW: ef.labelW || e.extra });
                y += D.rowH;
            });
        }

        sep(doc, y); y += D.rowH;
        return y;
    }

    // ── TABLA DE ÍTEMS ─────────────────────────────────────────────────────────
    // Sin columnas: cada ítem ocupa dos líneas
    function dibujarItems(doc, detalles, currentY) {
        const w = ancho();
        let y   = currentY;

        // Encabezado
        doc.fontSize(D.fontNormal).font('Helvetica-Bold')
            .text('CANT  DESCRIPCIÓN', D.margin, y, { width: w });
        y += D.rowH;

        doc.fontSize(D.fontSmall).font('Helvetica-Bold')
            .text('P.Unit    Desc    Subtotal', D.margin, y, { width: w, align: 'right' });
        y += D.rowH;

        sep(doc, y); y += D.rowH - 2;

        toArray(detalles).forEach((item, i) => {
            // Línea 1: cantidad + descripción
            const cant    = parseFloat(item.cantidad || 0);
            const cantStr = cant % 1 === 0 ? cant.toFixed(0) : cant.toFixed(2);
            const desc    = item.descripcion || '';

            const descW = w - c.items.descX;
            doc.fontSize(D.fontNormal).font('Helvetica-Bold')
                .text(cantStr, D.margin, y, { width: c.items.cantW });
            doc.font('Helvetica')
                .text(desc, D.margin + c.items.descX, y, { width: descW });
            y += Math.max(textoH(doc, desc, descW), D.rowH);

            // Línea 2: precio unitario + descuento + total
            const pu   = fmtNum(item.precioUnitario, 4);
            const dsc  = parseFloat(item.descuento || 0);
            const tot  = fmtNum(item.precioTotalSinImpuesto);
            const linea2 = dsc > 0
                ? `${pu}  -${fmtNum(dsc)}  ${tot}`
                : `${pu}${c.items.espaciosSinDescuento}${tot}`;

            doc.fontSize(D.fontSmall).font('Helvetica').fillColor('#444444')
                .text(linea2, D.margin, y, { width: w, align: 'right' });
            doc.fillColor('black');
            y += D.rowH - 1;

            // Separador ligero entre ítems (excepto el último)
            if (i < toArray(detalles).length - 1) {
                doc.moveTo(D.margin, y)
                    .lineTo(D.pageWidth - D.margin, y)
                    .dash(c.items.guion, { space: 2 }).stroke().undash();
                y += 3;
            }
        });

        sep(doc, y); y += D.rowH;
        return y;
    }

    // ── TOTALES ────────────────────────────────────────────────────────────────
    // Compacto pero con el desglose completo (normativa SRI)
    function dibujarTotales(doc, totalConImpuestos, resumen, labelTotal, currentY) {
        const w   = ancho();
        const imp = calcularImpuestos(totalConImpuestos);
        let y     = currentY;

        const rowTot = (label, valor, bold = false) => {
            doc.fontSize(D.fontNormal).font(bold ? 'Helvetica-Bold' : 'Helvetica');
            const lw = Math.floor(w * c.totales.etiqueta);
            doc.text(label, D.margin, y, { width: lw });
            doc.text(fmtNum(valor), D.margin + lw, y, { width: w - lw, align: 'right' });
            y += D.rowH;
        };

        // Subtotales por tarifa — siempre 15%, 5% y 0%, más las otras que traiga
        const tarifas = tarifasVisibles(imp);
        tarifas.forEach(t => rowTot(`Subtotal ${t}%`, imp.porTarifa[t]?.base || 0));
        rowTot('Subtotal 0%',                imp.porTarifa['0']?.base || 0);
        rowTot('No objeto IVA',              imp.noObjetoIVA || 0);
        rowTot('Exento IVA',                 imp.exentoIVA   || 0);
        rowTot(c.textos.subtotalSinImpuestos, resumen.totalSinImpuestos || 0);
        rowTot('Descuento',                  resumen.totalDescuento    || 0);
        rowTot('ICE',                        imp.totalICE              || 0);

        // IVA por tarifa — las mismas tarifas de arriba
        tarifas.forEach(t => rowTot(`IVA ${t}%`, imp.porTarifa[t]?.valor || 0));
        rowTot('IRBPNR',                     imp.totalIRBPNR || 0);
        rowTot('Propina',                    resumen.propina  || 0);

        // Total destacado (en 58 mm, con fondo gris)
        sep(doc, y); y += D.rowH - 2;
        const conFondo = c.totales.fondoTotal;
        if (conFondo) {
            doc.rect(D.margin, y, w, D.rowH + 2).fill(D.colorGris);
            doc.fillColor('black');
        }
        const yTotal = conFondo ? y + 1 : y;
        doc.fontSize(D.fontLarge).font('Helvetica-Bold')
            .text(labelTotal, D.margin, yTotal, { width: Math.floor(w * c.totales.etiquetaTotal) });
        doc.text(fmtNum(resumen.importeTotal || 0), D.margin, yTotal, { width: w, align: 'right' });
        y += D.rowH + (conFondo ? 4 : 2);

        return y;
    }

    // ── INFO ADICIONAL ─────────────────────────────────────────────────────────
    function dibujarInfoAdicional(doc, camposAdicionales, currentY) {
        const w      = ancho();
        const campos = toArray(camposAdicionales).map(parsearCampoAdicional)
            .filter(campo => campo.nombre);

        if (campos.length === 0) return currentY;

        let y = currentY;
        sep(doc, y); y += D.rowH;

        doc.fontSize(D.fontNormal).font('Helvetica-Bold')
            .text('Información Adicional', D.margin, y, { width: w }); y += D.rowH;

        campos.forEach(campo => {
            const lw = c.infoAdicional;
            const valorW = w - lw - 3;
            const valorStr = String(campo.valor);
            doc.fontSize(D.fontSmall).font('Helvetica-Bold')
                .text(String(campo.nombre), D.margin, y, { width: lw });
            doc.font('Helvetica')
                .text(valorStr, D.margin + lw + 3, y, { width: valorW });
            const h = doc.heightOfString(valorStr, { width: valorW });
            y += Math.max(h + D.lineGap, D.rowH - 1);
        });

        return y;
    }

    // ── FORMAS DE PAGO ─────────────────────────────────────────────────────────
    function dibujarFormasPago(doc, pagosArr, currentY) {
        const w     = ancho();
        const pagos = toArray(pagosArr);
        if (pagos.length === 0) return currentY;

        let y = currentY;
        sep(doc, y); y += D.rowH;

        doc.fontSize(D.fontNormal).font('Helvetica-Bold')
            .text('Formas de Pago', D.margin, y, { width: w }); y += D.rowH;

        pagos.forEach(pago => {
            const desc = FORMAS_PAGO[pago.formaPago] || pago.formaPago || '-';
            const lw   = Math.floor(w * c.formaPago);
            doc.fontSize(D.fontNormal).font('Helvetica')
                .text(desc, D.margin, y, { width: lw });
            doc.text(fmtMoney(pago.total), D.margin + lw, y, { width: w - lw, align: 'right' });
            y += D.rowH;
        });

        return y;
    }

    // ── PIE FINAL ──────────────────────────────────────────────────────────────
    function dibujarPieFinal(doc, currentY, emisor) {
        const marca = marcaKipu(emisor);
        if (marca === 'SIN_MARCA') return currentY;          // Pro / Al Día
        const [linea1, linea2] = marca === 'GRATIS'
            ? ['Facturado con Kipu', 'Factura electrónica gratis en kipu.ec']
            : ['Documento generado por kipu.ec', 'Facturación Electrónica Ecuador'];
        const w = ancho();
        let y   = currentY + c.pie.antes;
        sep(doc, y); y += D.rowH;
        doc.fontSize(D.fontSmall).font('Helvetica').fillColor('#777777')
            .text(linea1, D.margin, y, { width: w, align: 'center' });
        doc.text(linea2, D.margin, y + D.rowH - 2, { width: w, align: 'center' });
        doc.fillColor('black');
        return y + D.rowH * 2 + c.pie.despues;
    }

    return {
        dibujarCabecera,
        dibujarDatosComprador,
        dibujarItems,
        dibujarTotales,
        dibujarInfoAdicional,
        dibujarFormasPago,
        dibujarPieFinal,
    };
}

module.exports = { crearFormatoTicket };
