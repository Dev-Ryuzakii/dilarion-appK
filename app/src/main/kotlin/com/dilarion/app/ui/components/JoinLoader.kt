package com.dilarion.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dilarion.app.calls.ConnectPhase

/**
 * The "Connecting…" screen. Says what's happening when the first route
 * doesn't work, so a slow join reads as progress, not a hang. Mirrors
 * desktop's JoinLoader in GalleryView.tsx.
 */
@Composable
fun JoinLoader(
    phase: ConnectPhase?,
    rejoining: Boolean,
    accent: Color,
    modifier: Modifier = Modifier,
    onLeave: (() -> Unit)? = null,
) {
    val attempt = phase?.attempt ?: 1
    val title = if (rejoining) "Reconnecting…" else "Connecting…"
    val detail = when {
        phase == null || attempt <= 1 ->
            if (rejoining) "Your connection dropped. Getting you back in." else "Setting up audio and video"
        phase is ConnectPhase.Waiting -> "Trying another route…"
        else -> "Trying another route ($attempt of ${phase.maxAttempts})"
    }
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        CircularProgressIndicator(color = accent, strokeWidth = 3.dp, modifier = Modifier.size(32.dp))
        Spacer(Modifier.height(12.dp))
        Text(title, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(4.dp))
        Text(detail, color = Color.White.copy(alpha = 0.6f), fontSize = 13.sp, textAlign = TextAlign.Center)
        if (onLeave != null) {
            Spacer(Modifier.height(20.dp))
            OutlinedButton(onClick = onLeave, shape = RoundedCornerShape(50)) {
                Text("Leave", color = Color.White)
            }
        }
    }
}

/** Shown once every route failed: the reason, Try again (when it can help) and Leave. */
@Composable
fun JoinFailed(
    message: String,
    retryable: Boolean,
    accent: Color,
    onRetry: () -> Unit,
    onLeave: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(message, color = Color.White.copy(alpha = 0.85f), fontSize = 14.sp, textAlign = TextAlign.Center)
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (retryable) {
                Button(
                    onClick = onRetry,
                    shape = RoundedCornerShape(50),
                    colors = ButtonDefaults.buttonColors(containerColor = accent),
                ) { Text("Try again", color = Color.White, fontWeight = FontWeight.SemiBold) }
            }
            OutlinedButton(onClick = onLeave, shape = RoundedCornerShape(50)) {
                Text("Leave", color = Color.White)
            }
        }
    }
}
