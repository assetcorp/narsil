package com.margelo.nitro.narsil

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class NarsilReactNativePackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == NarsilSnapshotNetwork.NAME) NarsilSnapshotNetwork(reactContext) else null

    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
        val name = NarsilSnapshotNetwork.NAME
        mapOf(name to ReactModuleInfo(name, NarsilSnapshotNetwork::class.java.name, false, false, false, false))
    }

    companion object {
        init {
            try {
                NarsilReactNativeOnLoad.initializeNative()
            } catch (unsupportedAbi: UnsatisfiedLinkError) {
                android.util.Log.e("NarsilReactNative", "Narsil runs only on 64-bit Android", unsupportedAbi)
            }
        }
    }
}
