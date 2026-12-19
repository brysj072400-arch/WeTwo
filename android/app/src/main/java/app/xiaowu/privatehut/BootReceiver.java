package app.xiaowu.privatehut;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()) && MessageService.enabled(context)
                && MessageService.canNotify(context)) {
            try { MessageService.start(context, MessageService.START); }
            catch (IllegalStateException | SecurityException ignored) {
                // Start again when the user next opens the app.
            }
        }
    }
}
