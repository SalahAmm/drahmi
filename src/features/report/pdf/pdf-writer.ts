/**
 * Dependency-free PDF 1.4 writer: one full-page JPEG image per page.
 *
 * The report is rasterised in the browser (one JPEG per A4 page), then this
 * module assembles the smallest legal PDF around those bytes: a catalog, a
 * page tree, one /DCTDecode image XObject per page, an exact offset-based
 * cross-reference table and the trailer. No pdf-lib at runtime, no canvas,
 * no network: the structure is plain ASCII and JPEG bytes are copied raw.
 */

/** One rasterised A4 page: a JPEG plus the pixel size it was encoded at. */
export interface PdfImagePage {
  jpeg: Uint8Array
  width: number
  height: number
}

/** Document metadata written in the /Info dictionary. */
export interface PdfInfo {
  title: string
  creator?: string
}

/** A4 portrait, in PostScript points (210 × 297 mm). */
const PAGE_WIDTH_PT = 595.28
const PAGE_HEIGHT_PT = 841.89

const PDF_HEADER = '%PDF-1.4\n'
const DEFAULT_CREATOR = 'Drahmi'

/** PDF numbers never use exponent notation; three decimals is exact enough. */
function pdfNumber(value: number): string {
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

/** UTF-16BE hex string: the portable way to carry non-ASCII text in PDF 1.4. */
function utf16Hex(value: string): string {
  let hex = 'FEFF'
  for (let index = 0; index < value.length; index += 1) {
    hex += value.charCodeAt(index).toString(16).toUpperCase().padStart(4, '0')
  }
  return `<${hex}>`
}

/**
 * A PDF text string. Pure ASCII goes in a literal string with the three
 * reserved characters escaped; anything else becomes a UTF-16BE hex string so
 * the /Title keeps its accents and dashes. The document structure itself
 * always stays ASCII-only.
 */
function pdfText(value: string): string {
  let ascii = true
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code > 0x7e) {
      ascii = false
      break
    }
  }
  if (!ascii) return utf16Hex(value)
  return `(${value.replace(/[\\()]/g, (character) => `\\${character}`)})`
}

/** `D:YYYYMMDDHHmmSSZ`, the UTC timestamp PDF readers understand. */
function pdfTimestamp(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  return `D:${year}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(
    date.getUTCHours(),
  )}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
}

/** Sequential byte sink that remembers the offset of every PDF object. */
class ByteBuilder {
  private readonly parts: Uint8Array[] = []
  private length = 0

  /** Byte offset where the next pushed data will start. */
  get offset(): number {
    return this.length
  }

  push(bytes: Uint8Array): void {
    this.parts.push(bytes)
    this.length += bytes.length
  }

  /** Push ASCII-only structure; throws on anything else to keep the PDF legal. */
  pushAscii(text: string): void {
    const bytes = new Uint8Array(text.length)
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index)
      if (code > 0x7f) throw new Error('Caractère non ASCII dans la structure PDF')
      bytes[index] = code
    }
    this.push(bytes)
  }

  toUint8Array(): Uint8Array {
    const output = new Uint8Array(this.length)
    let cursor = 0
    for (const part of this.parts) {
      output.set(part, cursor)
      cursor += part.length
    }
    return output
  }
}

/**
 * Assemble an A4 portrait PDF from one JPEG per page. Each JPEG is drawn over
 * the whole page box (`W 0 0 H 0 0 cm`), so the canvas resolution never
 * changes the printed page size.
 */
export function writeImagePdf(pages: PdfImagePage[], info: PdfInfo): Uint8Array {
  if (pages.length === 0) throw new Error('Aucune page à assembler')

  const builder = new ByteBuilder()
  const offsets = new Map<number, number>()
  builder.pushAscii(PDF_HEADER)

  const beginObject = (id: number): void => {
    offsets.set(id, builder.offset)
    builder.pushAscii(`${id} 0 obj\n`)
  }
  const endObject = (): void => builder.pushAscii('endobj\n')

  const pageWidth = pdfNumber(PAGE_WIDTH_PT)
  const pageHeight = pdfNumber(PAGE_HEIGHT_PT)

  // 1 — document catalog.
  beginObject(1)
  builder.pushAscii('<< /Type /Catalog /Pages 2 0 R >>\n')
  endObject()

  // 2 — page tree. Page object ids are 3, 6, 9…; contents and images follow.
  const kids = pages.map((_, index) => `${3 + index * 3} 0 R`).join(' ')
  beginObject(2)
  builder.pushAscii(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\n`)
  endObject()

  pages.forEach((page, index) => {
    const pageId = 3 + index * 3
    const contentsId = pageId + 1
    const imageId = pageId + 2
    const imageName = `/Im${index + 1}`
    const contents = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm ${imageName} Do Q\n`

    beginObject(pageId)
    builder.pushAscii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
        `/Resources << /XObject << ${imageName} ${imageId} 0 R >> >> /Contents ${contentsId} 0 R >>\n`,
    )
    endObject()

    beginObject(contentsId)
    builder.pushAscii(`<< /Length ${contents.length} >>\nstream\n`)
    builder.pushAscii(contents)
    builder.pushAscii('endstream\n')
    endObject()

    beginObject(imageId)
    builder.pushAscii(
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    )
    builder.push(page.jpeg)
    builder.pushAscii('\nendstream\n')
    endObject()
  })

  // Last object — document information dictionary.
  const infoId = 3 + pages.length * 3
  const creationDate = pdfTimestamp(new Date())
  const creator = info.creator ?? DEFAULT_CREATOR
  beginObject(infoId)
  builder.pushAscii(
    `<< /Title ${pdfText(info.title)} /Creator ${pdfText(creator)} ` +
      `/CreationDate (${creationDate}) >>\n`,
  )
  endObject()

  // Exact offset-based cross-reference table; every entry is 20 bytes.
  const objectCount = infoId
  const xrefOffset = builder.offset
  builder.pushAscii(`xref\n0 ${objectCount + 1}\n`)
  builder.pushAscii('0000000000 65535 f \n')
  for (let id = 1; id <= objectCount; id += 1) {
    const offset = offsets.get(id)
    if (offset === undefined) throw new Error(`Objet PDF ${id} introuvable`)
    builder.pushAscii(`${String(offset).padStart(10, '0')} 00000 n \n`)
  }

  builder.pushAscii(
    `trailer\n<< /Size ${objectCount + 1} /Root 1 0 R /Info ${infoId} 0 R >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`,
  )

  return builder.toUint8Array()
}
