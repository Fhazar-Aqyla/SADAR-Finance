package com.sadarfinance.sadar_finance

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class SadarFirebaseMessagingService : FirebaseMessagingService() {

    companion object {
        const val PUSH_CHANNEL_ID = "sadar_finance_push_v4_urgent"
        const val TOPIC_ALL = "sadar_all"
        private const val TAG = "SadarFCM"
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.i(TAG, "New FCM token received (len=${token.length})")
        getSharedPreferences("sadar_fcm_prefs", Context.MODE_PRIVATE)
            .edit()
            .putString("fcm_token", token)
            .apply()
        FirebaseMessaging.getInstance().subscribeToTopic(TOPIC_ALL)
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)

        val data = remoteMessage.data
        val title = data["title"]?.takeIf { it.isNotBlank() }
            ?: remoteMessage.notification?.title?.takeIf { it.isNotBlank() }
            ?: "SADAR Finance"
        val body = data["body"]?.takeIf { it.isNotBlank() }
            ?: remoteMessage.notification?.body?.takeIf { it.isNotBlank() }
            ?: return
        val rawRoute = (data["action_route"] ?: data["actionRoute"] ?: "/dashboard").trim()
        val route = if (rawRoute.startsWith("/")) rawRoute else "/dashboard"
        val pushId = data["push_id"] ?: remoteMessage.messageId ?: System.currentTimeMillis().toString()
        val notifId = 7000 + (Math.abs(pushId.hashCode()) % 1500)

        showFcmNotification(notifId, title, body, route)
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                PUSH_CHANNEL_ID,
                "Notifikasi & Peringatan SADAR Finance",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Peringatan anggaran 50/30/20, tagihan rutin, piutang, dan pengumuman resmi SADAR Finance"
                enableVibration(true)
                enableLights(true)
            }
            manager.createNotificationChannel(channel)
        }
    }

    @SuppressLint("MissingPermission")
    private fun showFcmNotification(
        id: Int,
        title: String,
        body: String,
        route: String
    ) {
        try {
            ensureChannel()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
                if (!granted) return
            }

            val launchIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("action_route", route)
            }
            val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pendingIntent = PendingIntent.getActivity(this, id, launchIntent, pendingFlags)

            val notification = NotificationCompat.Builder(this, PUSH_CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_sadar)
                .setColor(0xFF1E3A8A.toInt())
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDefaults(NotificationCompat.DEFAULT_ALL)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build()

            NotificationManagerCompat.from(this).notify(id, notification)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to display FCM notification: ${e.message}", e)
        }
    }
}
