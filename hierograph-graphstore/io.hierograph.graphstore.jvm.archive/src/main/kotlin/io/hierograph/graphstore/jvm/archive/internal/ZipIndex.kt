/*
 * Copyright 2026 Gerd Wuetherich
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package io.hierograph.graphstore.jvm.archive.internal

import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.Inflater

/** A ZIP entry as found in the central directory, with the offset of its data. */
internal data class ZipEntryRef(
    val name: String,
    val method: Int,
    val compressedSize: Long,
    val size: Long,
    val dataOffset: Long,
)

/** Reads the central directory of a ZIP held in a [Blob]. ZIP64 archives are not supported. */
internal object ZipIndex {
    const val STORED = 0
    const val DEFLATED = 8

    private const val EOCD_SIG = 0x06054b50
    private const val CEN_SIG = 0x02014b50
    private const val LOC_SIG = 0x04034b50
    private const val EOCD_MIN = 22
    private const val LOC_HEADER = 30

    fun read(blob: Blob): List<ZipEntryRef> {
        val tailLen = minOf(blob.length, (EOCD_MIN + 0xFFFF).toLong()).toInt()
        val tail = blob.read(blob.length - tailLen, tailLen).order(ByteOrder.LITTLE_ENDIAN)
        var eocd = tailLen - EOCD_MIN
        while (eocd >= 0 && tail.getInt(eocd) != EOCD_SIG) eocd--
        if (eocd < 0) throw IOException("Not a ZIP archive (no end of central directory)")
        val count = tail.getShort(eocd + 10).toInt() and 0xFFFF
        val cenSize = tail.getInt(eocd + 12).toLong() and 0xFFFFFFFFL
        val cenOffset = tail.getInt(eocd + 16).toLong() and 0xFFFFFFFFL
        if (count == 0xFFFF || cenSize == 0xFFFFFFFFL || cenOffset == 0xFFFFFFFFL) {
            throw IOException("ZIP64 archives are not supported")
        }
        val cen = blob.read(cenOffset, cenSize.toInt()).order(ByteOrder.LITTLE_ENDIAN)
        val entries = ArrayList<ZipEntryRef>(count)
        var p = 0
        repeat(count) {
            if (cen.getInt(p) != CEN_SIG) throw IOException("Corrupt ZIP central directory at entry ${entries.size}")
            val method = cen.getShort(p + 10).toInt() and 0xFFFF
            val compressed = cen.getInt(p + 20).toLong() and 0xFFFFFFFFL
            val size = cen.getInt(p + 24).toLong() and 0xFFFFFFFFL
            val nameLen = cen.getShort(p + 28).toInt() and 0xFFFF
            val extraLen = cen.getShort(p + 30).toInt() and 0xFFFF
            val commentLen = cen.getShort(p + 32).toInt() and 0xFFFF
            val localOffset = cen.getInt(p + 42).toLong() and 0xFFFFFFFFL
            val nameBytes = ByteArray(nameLen).also { cen.get(p + 46, it) }
            val name = String(nameBytes, Charsets.UTF_8)
            if (!name.endsWith("/")) {
                // The data starts after the local header, whose name and extra lengths may differ from the
                // central directory's.
                val loc = blob.read(localOffset, LOC_HEADER).order(ByteOrder.LITTLE_ENDIAN)
                if (loc.getInt(0) != LOC_SIG) throw IOException("Corrupt ZIP local header for '$name'")
                val locName = loc.getShort(26).toInt() and 0xFFFF
                val locExtra = loc.getShort(28).toInt() and 0xFFFF
                entries += ZipEntryRef(name.substringAfterLast('/'), method, compressed, size, localOffset + LOC_HEADER + locName + locExtra)
            }
            p += 46 + nameLen + extraLen + commentLen
        }
        return entries
    }

    /** The entry's content: a slice of [blob] when STORED, else inflated into memory. */
    fun content(blob: Blob, entry: ZipEntryRef): Blob = when (entry.method) {
        STORED -> blob.slice(entry.dataOffset, entry.size)
        DEFLATED -> {
            val input = blob.read(entry.dataOffset, entry.compressedSize.toInt())
            val out = ByteBuffer.allocate(entry.size.toInt())
            val inflater = Inflater(true)
            try {
                inflater.setInput(input)
                while (out.hasRemaining() && !inflater.finished()) {
                    if (inflater.inflate(out) == 0 && inflater.needsInput()) break
                }
            } finally {
                inflater.end()
            }
            if (out.hasRemaining()) throw IOException("Truncated ZIP entry '${entry.name}'")
            Blob.Memory(out.flip())
        }
        else -> throw IOException("Unsupported ZIP compression method ${entry.method} for '${entry.name}'")
    }
}
