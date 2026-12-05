package com.dilarion.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.dilarion.app.BuildConfig
import com.dilarion.app.data.model.MutualPerson
import com.dilarion.app.ui.theme.TextSecondary

// Invite previews, WhatsApp-style: the faces of the people you know in the
// group or organization, and "Ada + 3 mutuals". Nobody else is named.

private val TINTS = listOf(0xFFE17055, 0xFF00B894, 0xFF0984E3, 0xFF6C5CE7, 0xFFFDCB6E, 0xFFE84393, 0xFF00CEC9, 0xFFD63031)

private fun tint(name: String): Color {
    var h = 0
    for (c in name) h = h * 31 + c.code
    return Color(TINTS[Math.floorMod(h, TINTS.size)])
}

private fun firstName(name: String): String = name.trim().split(Regex("\\s+")).firstOrNull()?.ifBlank { null } ?: name

/** "Ada is a member" / "Ada + 3 mutuals"; empty when you know nobody there. */
fun mutualsText(mutuals: List<MutualPerson>, count: Int): String {
    val first = mutuals.firstOrNull() ?: return ""
    val n = if (count > 0) count else mutuals.size
    if (n <= 0) return ""
    if (n == 1) return "${firstName(first.name)} is a member"
    val rest = n - 1
    return "${firstName(first.name)} + $rest mutual${if (rest == 1) "" else "s"}"
}

@Composable
fun MutualsRow(mutuals: List<MutualPerson>, count: Int, authToken: String?) {
    val text = mutualsText(mutuals, count)
    if (text.isEmpty()) return
    val context = LocalContext.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box {
            mutuals.forEachIndexed { i, m ->
                Box(
                    modifier = Modifier
                        .padding(start = (i * 20).dp)
                        .size(30.dp)
                        .clip(CircleShape)
                        .border(2.dp, MaterialTheme.colorScheme.surface, CircleShape)
                        .background(tint(m.username)),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(m.name.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    if (m.hasProfilePicture && authToken != null) {
                        val request = remember(m.username, authToken) {
                            ImageRequest.Builder(context)
                                .data("${BuildConfig.BASE_URL}users/${m.username}/profile-picture")
                                .addHeader("Authorization", "Bearer $authToken")
                                .crossfade(true)
                                .build()
                        }
                        AsyncImage(model = request, contentDescription = m.name, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                }
            }
        }
        Text(text, color = TextSecondary, fontSize = 13.sp)
    }
}
