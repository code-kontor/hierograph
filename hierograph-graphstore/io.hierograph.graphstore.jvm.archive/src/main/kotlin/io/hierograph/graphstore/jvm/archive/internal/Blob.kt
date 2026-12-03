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

import dev.hardwood.InputFile
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Path
import java.nio.file.StandardOpenOption

/** Bytes to read from: a range of a file, or a buffer in memory. */
internal sealed interface Blob {
    val length: Long
    fun read(offset: Long, length: Int): ByteBuffer
    fun slice(offset: Long, length: Long): Blob

    class FileRange(val path: Path, val start: Long, override val length: Long) : Blob {
        override fun read(offset: Long, length: Int): ByteBuffer =
            FileChannel.open(path, StandardOpenOption.READ).use { readFully(it, start + offset, length) }

        override fun slice(offset: Long, length: Long): Blob = FileRange(path, start + offset, length)
    }

    class Memory(private val buffer: ByteBuffer) : Blob {
        override val length: Long get() = buffer.limit().toLong()
        override fun read(offset: Long, length: Int): ByteBuffer = buffer.slice(offset.toInt(), length)
        override fun slice(offset: Long, length: Long): Blob = Memory(buffer.slice(offset.toInt(), length.toInt()))
    }

    companion object {
        fun readFully(channel: FileChannel, position: Long, length: Int): ByteBuffer {
            val buf = ByteBuffer.allocate(length)
            var pos = position
            while (buf.hasRemaining()) {
                val n = channel.read(buf, pos)
                if (n < 0) throw IOException("Unexpected end of file at $pos")
                pos += n
            }
            return buf.flip()
        }
    }
}

/**
 * A Hardwood [InputFile] over a [Blob]. A file range is served by positional reads on a channel held
 * between [open] and [close]; no memory mapping, so the file can be deleted while the input is open.
 */
internal class RangeInputFile(private val blob: Blob, private val name: String) : InputFile {
    private var channel: FileChannel? = null

    override fun open() {
        if (blob is Blob.FileRange && channel == null) channel = FileChannel.open(blob.path, StandardOpenOption.READ)
    }

    override fun readRange(offset: Long, length: Int): ByteBuffer {
        if (offset < 0 || length < 0 || offset + length > blob.length) {
            throw IndexOutOfBoundsException("$name: range $offset+$length outside 0..${blob.length}")
        }
        return when (blob) {
            is Blob.FileRange -> Blob.readFully(checkNotNull(channel) { "$name is not open" }, blob.start + offset, length)
            is Blob.Memory -> blob.read(offset, length)
        }
    }

    override fun length(): Long = blob.length

    override fun name(): String = name

    override fun close() {
        channel?.close()
        channel = null
    }
}
