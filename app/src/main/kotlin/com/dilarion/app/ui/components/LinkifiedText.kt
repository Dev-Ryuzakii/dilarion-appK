package com.dilarion.app.ui.components

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import com.dilarion.app.utils.MeetingLinks
import com.dilarion.app.utils.PendingMeetingLink

private const val LINK_TAG = "url"

/**
 * Chat text with its http(s) links tappable. A Dilarion meeting link opens
 * the meeting lobby in the app; any other web link opens in the browser.
 * Only http(s)/www. text is ever linked (see [MeetingLinks.splitLinks]), so
 * javascript:, file: and intent: text stays plain.
 *
 * Text without links is a plain [Text], so the bubble's own click and
 * long-press handling is untouched. With links, this handles both: a tap on
 * a link opens it, a tap elsewhere calls [onTapText], a long press calls
 * [onLongPress].
 */
@Composable
fun LinkifiedText(
    text: String,
    color: Color,
    style: TextStyle,
    linkColor: Color,
    modifier: Modifier = Modifier,
    onTapText: () -> Unit = {},
    onLongPress: () -> Unit = {},
) {
    val parts = remember(text) { MeetingLinks.splitLinks(text) }
    if (parts.none { it.href != null }) {
        Text(text, color = color, style = style, modifier = modifier)
        return
    }
    val context = LocalContext.current
    val annotated = remember(parts, linkColor) {
        buildAnnotatedString {
            for (p in parts) {
                val href = p.href
                if (href == null) {
                    append(p.text)
                } else {
                    pushStringAnnotation(LINK_TAG, href)
                    withStyle(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)) { append(p.text) }
                    pop()
                }
            }
        }
    }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    Text(
        annotated,
        color = color,
        style = style,
        onTextLayout = { layout = it },
        modifier = modifier.pointerInput(annotated) {
            detectTapGestures(
                onTap = { pos ->
                    val offset = layout?.getOffsetForPosition(pos)
                    val href = offset?.let { annotated.getStringAnnotations(LINK_TAG, it, it).firstOrNull()?.item }
                    if (href != null) openChatLink(context, href) else onTapText()
                },
                onLongPress = { onLongPress() },
            )
        },
    )
}

/** Meeting link → lobby (via the nav graph); other http(s) → browser. */
fun openChatLink(context: Context, href: String) {
    MeetingLinks.parseMeetingLink(href)?.let { code ->
        PendingMeetingLink.offer(code)
        return
    }
    com.dilarion.app.data.org.GuestInviteLinks.parse(href)?.let { token ->
        com.dilarion.app.data.org.PendingGuestInvite.offer(token)
        return
    }
    if (!MeetingLinks.isSafeWebLink(href)) return
    try {
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(href))
                .addCategory(Intent.CATEGORY_BROWSABLE)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    } catch (_: ActivityNotFoundException) {
        // No browser installed; nothing sensible to do.
    }
}
