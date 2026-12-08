package com.dilarion.app.ui.screens.chat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.ByteArrayInputStream
import java.io.File
import java.util.zip.ZipInputStream

/**
 * What the in-app document viewer can show for a file.
 *
 * Chat documents arrive as plain bytes of any type. The viewer used to hand
 * every file to PdfRenderer, so Word, Excel, PowerPoint and text files all
 * failed with "Couldn't open this document" — which people read as "it won't
 * decrypt". Files are now sniffed by their first bytes, not by name or MIME.
 */
internal sealed interface DocPreview {
    data class Pages(val pages: List<Bitmap>, val shown: Int, val total: Int) : DocPreview
    data class Text(val text: String, val label: String, val truncated: Boolean) : DocPreview
    data class Unsupported(val message: String) : DocPreview
}

private const val MAX_PDF_PAGES = 40
private const val MAX_PAGE_WIDTH_PX = 1600
private const val MAX_TEXT_CHARS = 200_000
private const val MAX_ZIP_ENTRY_BYTES = 20 * 1024 * 1024

private fun startsWith(bytes: ByteArray, vararg prefix: Int): Boolean =
    bytes.size >= prefix.size && prefix.indices.all { bytes[it].toInt() and 0xFF == prefix[it] }

internal fun isPdf(bytes: ByteArray): Boolean {
    // "%PDF" may follow a few junk bytes in real-world files.
    val head = String(bytes, 0, minOf(bytes.size, 1024), Charsets.ISO_8859_1)
    return head.contains("%PDF-")
}

private fun isZip(bytes: ByteArray) = startsWith(bytes, 0x50, 0x4B, 0x03, 0x04)

/** Plain text: no NUL bytes in the first 8 KB and it decodes as UTF-8. */
private fun looksLikeText(bytes: ByteArray): Boolean {
    if (bytes.isEmpty()) return false
    val n = minOf(bytes.size, 8192)
    for (i in 0 until n) if (bytes[i].toInt() == 0) return false
    // Cutting at n may split a multi-byte character; allow up to 3 bytes of slack.
    return (0..minOf(3, n - 1)).any { trim ->
        runCatching {
            Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes, 0, n - trim)); true
        }.getOrDefault(false)
    }
}

private val XML_TAG = Regex("<[^>]+>")
private val BLANK_LINES = Regex("\n{3,}")

private fun xmlText(xml: String, paragraphEnd: String): String =
    xml.replace(paragraphEnd, "\n")
        .replace(Regex("<w:tab/>|<a:tab/>"), "\t")
        .replace(Regex("<w:br/>|<a:br/>|<w:cr/>"), "\n")
        .replace(XML_TAG, "")
        .replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'")
        .replace(Regex("&#(\\d+);")) { m -> m.groupValues[1].toIntOrNull()?.let { String(Character.toChars(it)) } ?: "" }
        .replace("&amp;", "&")

/** Text of an Office (OOXML) file: Word paragraphs, slide text or sheet cells. */
private fun officeText(bytes: ByteArray): DocPreview? {
    val parts = sortedMapOf<String, String>(compareBy<String>({ it.length }, { it }))
    var kind: String? = null
    ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
        while (true) {
            val entry = zip.nextEntry ?: break
            val name = entry.name
            val wanted = name == "word/document.xml" ||
                (name.startsWith("ppt/slides/slide") && name.endsWith(".xml")) ||
                name == "xl/sharedStrings.xml"
            if (!wanted) continue
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            while (true) {
                val r = zip.read(buf)
                if (r <= 0) break
                out.write(buf, 0, r)
                if (out.size() > MAX_ZIP_ENTRY_BYTES) break
            }
            parts[name] = out.toString(Charsets.UTF_8.name())
            kind = when {
                name.startsWith("word/") -> "Word document"
                name.startsWith("ppt/") -> "Presentation"
                else -> "Spreadsheet"
            }
        }
    }
    if (parts.isEmpty()) return null
    val text = parts.entries.joinToString("\n\n") { (name, xml) ->
        when {
            name.startsWith("ppt/slides/slide") -> "— Slide ${name.removePrefix("ppt/slides/slide").removeSuffix(".xml")} —\n" + xmlText(xml, "</a:p>")
            name == "xl/sharedStrings.xml" -> xmlText(xml, "</si>")
            else -> xmlText(xml, "</w:p>")
        }
    }.replace(BLANK_LINES, "\n\n").trim()
    if (text.isBlank()) return DocPreview.Unsupported("This ${kind?.lowercase() ?: "file"} has no text to preview. Open it on Dilarion desktop.")
    val truncated = text.length > MAX_TEXT_CHARS
    return DocPreview.Text(text.take(MAX_TEXT_CHARS), "$kind · text only, formatting isn't shown on mobile", truncated)
}

private fun renderPdf(context: Context, bytes: ByteArray): DocPreview {
    // PdfRenderer needs a seekable descriptor: write a temp file, open it, and
    // unlink it at once so no path to the bytes stays on disk.
    val tmp = File.createTempFile("docpreview", ".pdf", context.cacheDir)
    val pfd = try {
        tmp.writeBytes(bytes)
        ParcelFileDescriptor.open(tmp, ParcelFileDescriptor.MODE_READ_ONLY)
    } finally {
        tmp.delete()
    }
    pfd.use {
        PdfRenderer(it).use { renderer ->
            val total = renderer.pageCount
            val shown = minOf(total, MAX_PDF_PAGES)
            val pages = (0 until shown).map { i ->
                renderer.openPage(i).use { page ->
                    // 2x for sharpness, capped so a large page can't exhaust memory.
                    val scale = minOf(2f, MAX_PAGE_WIDTH_PX.toFloat() / page.width.coerceAtLeast(1))
                    val bmp = Bitmap.createBitmap(
                        (page.width * scale).toInt().coerceAtLeast(1),
                        (page.height * scale).toInt().coerceAtLeast(1),
                        Bitmap.Config.ARGB_8888,
                    )
                    bmp.eraseColor(Color.WHITE)
                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                    bmp
                }
            }
            return DocPreview.Pages(pages, shown, total)
        }
    }
}

/** Decide how to show these bytes. Runs on a background thread. */
internal fun buildDocPreview(context: Context, bytes: ByteArray): DocPreview = when {
    bytes.isEmpty() -> DocPreview.Unsupported("This document is empty.")
    isPdf(bytes) -> renderPdf(context, bytes)
    isZip(bytes) -> officeText(bytes)
        ?: DocPreview.Unsupported("This file type can't be previewed on mobile. Open it on Dilarion desktop.")
    looksLikeText(bytes) -> {
        val text = String(bytes, Charsets.UTF_8)
        DocPreview.Text(text.take(MAX_TEXT_CHARS), "Text file", text.length > MAX_TEXT_CHARS)
    }
    startsWith(bytes, 0xD0, 0xCF, 0x11, 0xE0) ->
        DocPreview.Unsupported("Older Office files (.doc, .xls, .ppt) can't be previewed on mobile. Open it on Dilarion desktop.")
    else -> DocPreview.Unsupported("This file type can't be previewed on mobile. Open it on Dilarion desktop.")
}
