package com.margelo.nitro.narsil

import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.modules.network.OkHttpClientProvider
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.NullType
import com.margelo.nitro.core.Promise
import java.io.IOException
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.Response

@Keep
@DoNotStrip
class HybridNarsilSnapshotNetwork : HybridNarsilSnapshotNetworkSpec() {
    private companion object {
        const val MAX_READ_BYTES = 64 * 1024
    }

    private class Download(val call: Call) {
        private var response: Response? = null
        private var cancelled = false
        private var reading = false

        @Synchronized
        fun attach(value: Response): Boolean {
            if (cancelled) return false
            response = value
            return true
        }

        fun read(limit: Int): Variant_NullType_ArrayBuffer {
            val active = synchronized(this) {
                val value = response ?: throw IOException("The snapshot response is closed")
                check(!reading) { "A snapshot read is pending" }
                reading = true
                value
            }
            try {
                val source = requireNotNull(active.body).source()
                val buffer = ByteBuffer.allocateDirect(limit)
                while (buffer.hasRemaining() && source.read(buffer) != -1) {}
                if (buffer.position() == 0) return Variant_NullType_ArrayBuffer.First(NullType.NULL)
                buffer.flip()
                return Variant_NullType_ArrayBuffer.Second(ArrayBuffer.wrap(buffer.slice()))
            } finally {
                val close = synchronized(this) {
                    reading = false
                    cancelled
                }
                if (close) active.close()
            }
        }

        fun cancel() {
            val idle = synchronized(this) {
                cancelled = true
                val value = if (reading) null else response
                response = null
                value
            }
            call.cancel()
            idle?.close()
        }
    }

    private val client = OkHttpClientProvider.getOkHttpClient()
    private val downloads = ConcurrentHashMap<String, Download>()

    override fun open(id: String, url: String, headers: Map<String, String>): Promise<SnapshotResponse> {
        val request = Request.Builder().url(url.toHttpUrl())
        for ((key, value) in headers) request.header(key, value)
        request.header("Accept-Encoding", "identity")
        val download = Download(client.newCall(request.build()))
        check(downloads.putIfAbsent(id, download) == null) { "The snapshot request is already open" }
        val promise = Promise<SnapshotResponse>()
        try {
            download.call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    downloads.remove(id, download)
                    promise.reject(e)
                }

                override fun onResponse(call: Call, response: Response) {
                    if (!download.attach(response)) {
                        response.close()
                        promise.reject(IOException("The snapshot request was cancelled"))
                        return
                    }
                    val fields = response.headers.associate { (key, value) -> key to value }
                    promise.resolve(SnapshotResponse(response.code.toDouble(), fields))
                }
            })
        } catch (e: Exception) {
            downloads.remove(id, download)
            download.cancel()
            promise.reject(e)
        }
        return promise
    }

    override fun read(id: String, bytes: Double): Promise<Variant_NullType_ArrayBuffer> {
        val limit = bytes.toInt()
        require(limit in 1..MAX_READ_BYTES && bytes == limit.toDouble()) { "The snapshot read size is invalid" }
        val download = downloads[id] ?: throw IOException("The snapshot request was cancelled")
        val promise = Promise<Variant_NullType_ArrayBuffer>()
        client.dispatcher.executorService.execute {
            try {
                promise.resolve(download.read(limit))
            } catch (e: Exception) {
                promise.reject(e)
            }
        }
        return promise
    }

    override fun cancel(id: String) {
        downloads.remove(id)?.cancel()
    }

    override fun dispose() {
        downloads.keys.forEach { cancel(it) }
        super.dispose()
    }
}
