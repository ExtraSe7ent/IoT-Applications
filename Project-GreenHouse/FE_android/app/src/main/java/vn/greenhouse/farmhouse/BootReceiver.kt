package vn.greenhouse.farmhouse

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

// After the phone restarts, notifications carry on if the user had switched them on.
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) WatchService.resume(context)
    }
}
