package com.margelo.nitro.narsil

import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response

class NarsilSnapshotNetwork(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    companion object {
        const val NAME = "NarsilSnapshotNetwork"
        private const val MAX_READ_BYTES = 64 * 1024
    }

    private class Download(val call: Call) {
        @Volatile var response: Response? = null
    }

    private val downloads = ConcurrentHashMap<String, Download>()
    private val reads = Executors.newCachedThreadPool()

    override fun getName() = NAME

    @ReactMethod
    fun open(id: String, url: String, headers: ReadableMap, promise: Promise) {
        try {
            val request = Request.Builder().url(url).header("Accept-Encoding", "identity")
            val keys = headers.keySetIterator()
            while (keys.hasNextKey()) {
                val key = keys.nextKey()
                headers.getString(key)?.let { request.header(key, it) }
            }
            val call = OkHttpClientProvider.getOkHttpClient().newCall(request.build())
            val download = Download(call)
            check(downloads.putIfAbsent(id, download) == null) { "The snapshot request is already open" }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    downloads.remove(id, download)
                    promise.reject("EIO", e)
                }

                override fun onResponse(call: Call, response: Response) {
                    download.response = response
                    if (downloads[id] !== download) {
                        response.close()
                        promise.reject("ECANCELED", "The snapshot request was cancelled")
                        return
                    }
                    val fields = Arguments.createMap()
                    for (key in response.headers.names()) fields.putString(key, response.header(key))
                    promise.resolve(Arguments.createMap().apply {
                        putInt("status", response.code)
                        putMap("headers", fields)
                    })
                }
            })
        } catch (e: Exception) {
            promise.reject("EIO", e)
        }
    }

    @ReactMethod
    fun read(id: String, bytes: Double, promise: Promise) {
        val download = downloads[id]
        if (download == null || bytes.toInt() !in 1..MAX_READ_BYTES) {
            promise.reject("EINVAL", "The snapshot request or read size is invalid")
            return
        }
        reads.execute {
            try {
                val result = synchronized(download) {
                    val input = download.response?.body?.byteStream() ?: throw IOException("The snapshot response is closed")
                    val buffer = ByteArray(bytes.toInt())
                    val count = input.read(buffer)
                    if (count < 0) null else Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP)
                }
                promise.resolve(result)
            } catch (e: Exception) {
                promise.reject("EIO", e)
            }
        }
    }

    @ReactMethod
    fun cancel(id: String) {
        val download = downloads.remove(id) ?: return
        download.call.cancel()
        synchronized(download) { download.response?.close() }
    }

    override fun invalidate() {
        downloads.keys.forEach { cancel(it) }
        reads.shutdownNow()
        super.invalidate()
    }
}
