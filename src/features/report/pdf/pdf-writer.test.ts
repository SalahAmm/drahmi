import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'

import { writeImagePdf } from './pdf-writer'
import type { PdfImagePage } from './pdf-writer'

// Smallest useful fixture: a real 8 × 8 white JPEG encoded by libjpeg (631 B).
const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD6pooooA//2Q=='

const A4_WIDTH_PT = 595.28
const A4_HEIGHT_PT = 841.89
const A4_TOLERANCE = 0.01

function tinyJpeg(): Uint8Array {
  const binary = atob(TINY_JPEG_BASE64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function imagePage(): PdfImagePage {
  return { jpeg: tinyJpeg(), width: 8, height: 8 }
}

/** Decode the structural bytes one-to-one (every byte becomes one char). */
function latin1(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return text
}

/** All image XObjects embedded in the document, in file order. */
function imageStreams(document: PDFDocument): PDFRawStream[] {
  const streams: PDFRawStream[] = []
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (
      object instanceof PDFRawStream &&
      object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image'
    ) {
      streams.push(object)
    }
  }
  return streams
}

/** Byte offset carried by the last `startxref` of the file. */
function startxrefOffset(bytes: Uint8Array): number {
  const text = latin1(bytes)
  const eof = text.lastIndexOf('%%EOF')
  const marker = text.lastIndexOf('startxref', eof)
  const offset = Number.parseInt(text.slice(marker + 'startxref'.length).trim(), 10)
  if (!Number.isInteger(offset)) throw new Error('startxref missing')
  return offset
}

describe('writeImagePdf', () => {
  it('refuses to assemble a document without pages', () => {
    expect(() => writeImagePdf([], { title: 'Bilan' })).toThrow('Aucune page à assembler')
  })

  it('writes a parseable single-page A4 document with embedded metadata', async () => {
    const bytes = writeImagePdf([imagePage()], {
      title: 'Bilan des ventes — Literie & Lits',
      creator: 'Drahmi',
    })

    expect(new TextDecoder().decode(bytes.slice(0, 8))).toBe('%PDF-1.4')

    const document = await PDFDocument.load(bytes)
    expect(document.getPageCount()).toBe(1)

    const page = document.getPage(0)
    const { width, height } = page.getSize()
    expect(Math.abs(width - A4_WIDTH_PT)).toBeLessThan(A4_TOLERANCE)
    expect(Math.abs(height - A4_HEIGHT_PT)).toBeLessThan(A4_TOLERANCE)

    expect(document.getTitle()).toBe('Bilan des ventes — Literie & Lits')
    expect(document.getCreator()).toBe('Drahmi')

    const images = imageStreams(document)
    expect(images).toHaveLength(1)
    expect(Array.from(images[0]?.contents ?? [])).toEqual(Array.from(tinyJpeg()))

    const text = latin1(bytes)
    const xrefOffset = startxrefOffset(bytes)
    expect(text.slice(xrefOffset, xrefOffset + 4)).toBe('xref')
    expect(text).toMatch(/\/CreationDate \(D:\d{14}Z\)/)
  })

  it('writes two independent pages, one image each', async () => {
    const bytes = writeImagePdf([imagePage(), imagePage()], { title: 'Deux pages' })

    const document = await PDFDocument.load(bytes)
    expect(document.getPageCount()).toBe(2)
    expect(imageStreams(document)).toHaveLength(2)
    expect(document.getTitle()).toBe('Deux pages')

    for (const page of document.getPages()) {
      const { width, height } = page.getSize()
      expect(Math.abs(width - A4_WIDTH_PT)).toBeLessThan(A4_TOLERANCE)
      expect(Math.abs(height - A4_HEIGHT_PT)).toBeLessThan(A4_TOLERANCE)
    }
  })

  it('points every cross-reference entry at its object offset', async () => {
    const bytes = writeImagePdf([imagePage(), imagePage()], { title: 'Offset' })
    const text = latin1(bytes)
    const xrefOffset = startxrefOffset(bytes)

    const [, sizeLine, ...entries] = text.slice(xrefOffset).split('\n')
    expect(sizeLine).toBe('0 10')
    expect(Number.parseInt(entries[0] ?? '', 10)).toBe(0)

    for (let id = 1; id <= 9; id += 1) {
      const entry = entries[id]
      expect(entry).toBeDefined()
      // 20 bytes on disk: 19 characters plus the newline split() consumed.
      expect(entry).toHaveLength(19)
      const offset = Number.parseInt(entry?.slice(0, 10) ?? '', 10)
      expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`)
    }
  })

  it('defaults the creator and keeps the title readable for a PDF reader', async () => {
    const bytes = writeImagePdf([imagePage()], { title: 'Bilan 2026' })
    const document = await PDFDocument.load(bytes)
    expect(document.getCreator()).toBe('Drahmi')
    expect(document.getTitle()).toBe('Bilan 2026')
  })
})
