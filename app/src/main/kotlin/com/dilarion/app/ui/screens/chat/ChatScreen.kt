@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package com.dilarion.app.ui.screens.chat

import android.Manifest
import com.afribase.watch.compose.watchBlock
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.*
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.Image
import com.dilarion.app.R
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.compose.runtime.collectAsState
import androidx.compose.foundation.lazy.items
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.dilarion.app.data.model.MediaItem
import com.dilarion.app.data.model.Message
import com.dilarion.app.ui.theme.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Locale
import com.dilarion.app.utils.toUserMessage

private val DECOY_PHRASES = listOf(
    "I will share the project update before the review.",
    "Can you confirm the deadline for this task?",
    "The client feedback is ready for review.",
    "I am checking the numbers before sending the report.",
    "The ticket is assigned and the fix is in progress.",
    "Please review the draft and add your notes.",
    "I will send the updated file after the meeting.",
    "The approval is still pending with operations.",
    "Can we review the timeline on the next call?",
    "The deployment is complete and the system looks stable.",
    "I added the requested changes to the document.",
    "The support team is checking the issue now.",
)

private fun decoyFor(id: Int): String = DECOY_PHRASES[id.mod(DECOY_PHRASES.size)]

/** Server decoy when present, otherwise a stable local phrase for this message. */
private fun decoyTextFor(message: Message): String =
    message.decoyContent?.takeIf { it.isNotBlank() } ?: decoyFor(message.id)

/**
 * True when [text] is raw ciphertext (base64 / hex blob) rather than readable text.
 * Guards against ever painting an encrypted payload into a bubble when the message
 * was not tagged content_type="encrypted" by the server.
 */
private fun looksLikeCiphertext(text: String?): Boolean {
    if (text.isNullOrBlank() || text.length < 24) return false
    if (text.any { it.isWhitespace() }) return false
    return text.all { it.isLetterOrDigit() || it == '+' || it == '/' || it == '=' || it == '-' || it == '_' }
}

private fun isVoiceMedia(item: MediaItem): Boolean =
    item.contentType?.contains("voice", ignoreCase = true) == true ||
            item.mediaType.contains("voice", ignoreCase = true) ||
            item.filename.endsWith(".mp4") && item.mediaType.contains("audio", ignoreCase = true)

private fun isImageMedia(item: MediaItem): Boolean =
    item.contentType?.startsWith("image/") == true || item.mediaType.contains("photo", ignoreCase = true)

private fun isVideoMedia(item: MediaItem): Boolean =
    item.contentType?.startsWith("video/") == true || item.mediaType.contains("video", ignoreCase = true)

/** Generic files/documents — get a decoy on first open rather than the plain lock icon. */
private fun isDocumentMedia(item: MediaItem): Boolean {
    if (isVoiceMedia(item) || isImageMedia(item) || isVideoMedia(item)) return false
    val ct = item.contentType
    // text/* (plain, csv, markdown) used to fall through to the image bubble and render blank.
    return ct?.startsWith("application/") == true || ct?.startsWith("media/") == true || ct?.startsWith("text/") == true ||
        item.mediaType == "raw"
}

/** Classifies a picked file's MIME type before upload — documents get a decoy-kind prompt. */
private fun isDocumentMime(mime: String?): Boolean =
    mime != null && !mime.startsWith("image/") && !mime.startsWith("video/") && !mime.startsWith("audio/")

/** Best-effort check that bytes are readable text, not binary — Document Q&A
 * only makes sense for text content; there's no on-device PDF text extraction
 * here, so a PDF (the common case) just won't offer the Ask button. */
private fun looksLikeText(bytes: ByteArray): Boolean {
    if (bytes.isEmpty()) return false
    val sample = bytes.take(8000)
    var suspicious = 0
    for (b in sample) {
        val c = b.toInt() and 0xFF
        if (c == 0) return false
        if (c < 9 || (c in 14..31)) suspicious++
    }
    return suspicious.toFloat() / sample.size < 0.01f
}

/** Must match DECOY_KINDS in the backend. */
private val DECOY_KIND_LABELS = listOf(
    "invoice" to "Invoice",
    "delivery" to "Delivery note",
    "minutes" to "Meeting minutes",
    "memo" to "Memo",
)

// Stand-in photos the server can generate for a real photo/video
// (backend decoy_image.IMAGE_DECOY_KINDS) — what everyone sees until the
// master token unlocks the real one.
private val IMAGE_DECOY_KIND_LABELS = listOf(
    "meme" to "Meme",
    "screenshot" to "Screenshot",
    "receipt" to "Receipt",
    "whiteboard" to "Whiteboard",
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    username: String,
    groupId: Int?,
    groupName: String?,
    onBack: () -> Unit,
    onCall: ((String) -> Unit)? = null,
    /** Group only: open the group info screen (description, timer, invite, members). */
    onOpenGroupInfo: ((Int) -> Unit)? = null,
    /** Group only: start a WhatsApp-style group call — "voice" or "video". */
    onGroupCall: ((groupId: Int, groupName: String, callType: String) -> Unit)? = null,
    /** Join tapped on a group-call card in the thread. */
    onJoinGroupCall: ((conferenceId: Int, groupId: Int, groupName: String, callType: String, startedBy: String) -> Unit)? = null,
    /** Join tapped on an instant-meeting card in the thread. */
    onJoinMeeting: ((conferenceId: Int, invitedBy: String) -> Unit)? = null,
    /** Join tapped on a scheduled-meeting card in the thread. */
    onJoinScheduledMeeting: ((joinCode: String, title: String?) -> Unit)? = null,
    viewModel: ChatViewModel = hiltViewModel(),
) {
    val context = LocalContext.current

    LaunchedEffect(username, groupId) { viewModel.init(username, groupId) }

    val uiState by viewModel.uiState.collectAsState()
    val listState = rememberLazyListState()
    var inputText by remember { mutableStateOf("") }
    // Which specific message/media key is being unlocked right now — null means
    // no dialog showing. Never a global "unlock everything" toggle.
    var unlockTarget by remember { mutableStateOf<String?>(null) }
    var unlockError by remember { mutableStateOf<String?>(null) }
    var viewerImagePath by remember { mutableStateOf<String?>(null) }
    var videoViewerPath by remember { mutableStateOf<String?>(null) }
    var pendingDocUri by remember { mutableStateOf<Uri?>(null) }
    var pendingImageUri by remember { mutableStateOf<Uri?>(null) }

    val combinedItems = remember(uiState.messages, uiState.mediaItems) {
        viewModel.getCombinedItems()
    }

    val displayName = if (groupId != null) (groupName ?: "Group") else username

    // Removed from the group, or it was deleted — leave the thread.
    LaunchedEffect(uiState.groupGone) { if (uiState.groupGone) onBack() }

    LaunchedEffect(combinedItems.size) {
        if (combinedItems.isNotEmpty()) listState.animateScrollToItem(combinedItems.size - 1)
    }

    // Attachment picker — any file; documents get a decoy-kind prompt before upload
    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            val mime = context.contentResolver.getType(uri)
            if (isDocumentMime(mime)) pendingDocUri = uri else pendingImageUri = uri
        }
    }

    // Audio permission
    val audioPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) viewModel.startRecording(context)
    }

    uiState.error?.let { err ->
        AlertDialog(
            onDismissRequest = viewModel::clearError,
            title = { Text("Error") },
            text = { Text(err) },
            confirmButton = { TextButton(onClick = viewModel::clearError) { Text("OK") } },
        )
    }

    unlockTarget?.let { target ->
        UnlockDialog(
            error = unlockError,
            onDismiss = { unlockTarget = null; unlockError = null },
            onConfirm = { token ->
                val ok = viewModel.unlock(token, target)
                if (ok) {
                    unlockTarget = null; unlockError = null
                    when (target) {
                        "copilot_summarize" -> viewModel.summarizeThread()
                        "copilot_suggest" -> viewModel.suggestReply()
                    }
                } else unlockError = "Incorrect master token"
            },
        )
    }

    uiState.copilotResult?.let { result ->
        CopilotResultDialog(result = result, onDismiss = viewModel::clearCopilotResult)
    }

    if (uiState.showMediaPicker) {
        com.dilarion.app.ui.components.MediaPickerSheet(
            gifs = uiState.gifs,
            gifsLoading = uiState.gifsLoading,
            gifsError = uiState.gifsError,
            onSearchGifs = { q -> viewModel.searchGifs(q) },
            onPickEmoji = { emoji -> inputText += emoji },
            onPickGif = { gif -> viewModel.toggleMediaPicker(false); viewModel.sendSpecial(gif.url ?: "", "gif") },
            onPickSticker = { id -> viewModel.toggleMediaPicker(false); viewModel.sendSpecial("sticker:$id", "sticker") },
            onDismiss = { viewModel.toggleMediaPicker(false) },
        )
    }

    if (uiState.showContactInfo) {
        ContactInfoDialog(
            username = displayName,
            mediaCount = uiState.mediaItems.size,
            starredCount = uiState.starredIds.size,
            isMuted = uiState.chatSettings?.isMuted ?: false,
            isArchived = uiState.chatSettings?.isArchived ?: false,
            isLocked = uiState.chatSettings?.isLocked ?: false,
            onCall = { if (onCall != null) { viewModel.toggleContactInfo(false); onCall(username) } },
            onToggleMute = { viewModel.toggleMute() },
            onToggleArchive = { viewModel.toggleArchive() },
            onToggleLock = { viewModel.toggleLock() },
            onDelete = { viewModel.toggleContactInfo(false); viewModel.deleteChatForMe { onBack() } },
            onDismiss = { viewModel.toggleContactInfo(false) },
        )
    }

    if (uiState.showMembersSheet) {
        MembersSheetDialog(
            members = uiState.groupMembers,
            currentUsername = uiState.currentUsername,
            busy = uiState.groupAdminBusy,
            error = uiState.groupAdminError,
            onPromote = viewModel::promoteMember,
            onDemote = viewModel::demoteMember,
            onDismiss = { viewModel.toggleMembersSheet(false) },
        )
    }

    var deleteTarget by remember { mutableStateOf<com.dilarion.app.data.model.Message?>(null) }
    deleteTarget?.let { target ->
        val mine = target.sender == uiState.currentUsername
        val canEveryone = !target.isDeleted && (mine || viewModel.isGroupAdmin())
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text("Delete message?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (!mine && canEveryone) {
                        Text("As a group admin you can remove this message for everyone.", color = TextSecondary, fontSize = 13.sp)
                    }
                    if (canEveryone) {
                        TextButton(onClick = { viewModel.deleteMessage(target, "everyone"); deleteTarget = null }, modifier = Modifier.fillMaxWidth()) {
                            Text("Delete for everyone", color = DilarionRed, modifier = Modifier.fillMaxWidth(), textAlign = androidx.compose.ui.text.style.TextAlign.End)
                        }
                    }
                    TextButton(onClick = { viewModel.deleteMessage(target, "me"); deleteTarget = null }, modifier = Modifier.fillMaxWidth()) {
                        Text("Delete for me", color = DilarionRed, modifier = Modifier.fillMaxWidth(), textAlign = androidx.compose.ui.text.style.TextAlign.End)
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text("Cancel") } },
        )
    }

    var translateTargetText by remember { mutableStateOf<String?>(null) }
    translateTargetText?.let { text ->
        TranslateLanguageDialog(
            onDismiss = { translateTargetText = null },
            onConfirm = { lang -> viewModel.translateMessage(text, lang); translateTargetText = null },
        )
    }

    uiState.viewingDocumentKey?.let { key ->
        val bytes = viewModel.getDocumentBytes(key)
        if (bytes != null) {
            DocumentViewerDialog(
                bytes = bytes,
                onDismiss = { viewModel.closeDocumentViewer() },
                onAsk = if (looksLikeText(bytes)) { q -> viewModel.askDocumentQuestion(bytes, q) } else null,
            )
        }
    }

    viewerImagePath?.let { path ->
        FullScreenImageViewer(imagePath = path, onDismiss = { viewerImagePath = null })
    }

    videoViewerPath?.let { path ->
        FullScreenVideoViewer(videoPath = path, onDismiss = { videoViewerPath = null })
    }

    pendingDocUri?.let { uri ->
        DecoyKindDialog(
            onPick = { kind -> viewModel.sendAttachment(uri, context, kind); pendingDocUri = null },
            onDismiss = { pendingDocUri = null },
        )
    }

    pendingImageUri?.let { uri ->
        DecoyKindDialog(
            onPick = { kind -> viewModel.sendAttachment(uri, context, kind); pendingImageUri = null },
            onDismiss = { pendingImageUri = null },
            title = "Decoy photo",
            kinds = IMAGE_DECOY_KIND_LABELS,
            // No kind → the server picks a real-looking stock photo.
            defaultLabel = "Real-looking photo (default)",
        )
    }

    if (uiState.forwardTarget != null) {
        var forwardUsername by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { viewModel.setForwardTarget(null) },
            title = { Text("Forward message") },
            text = {
                Column {
                    OutlinedTextField(
                        value = forwardUsername,
                        onValueChange = { forwardUsername = it },
                        placeholder = { Text("Recipient username") },
                        singleLine = true,
                    )
                    uiState.forwardError?.let {
                        Text(it, color = Color(0xFFEF4444), fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { viewModel.forwardMessage(forwardUsername) }, enabled = forwardUsername.isNotBlank()) { Text("Forward") }
            },
            dismissButton = {
                TextButton(onClick = { viewModel.setForwardTarget(null) }) { Text("Cancel") }
            },
        )
    }

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.Default.ArrowBack, "Back", tint = SurfaceWhite)
                    }
                },
                title = {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = if (groupId == null) Modifier.clickable { viewModel.toggleContactInfo(true) }
                        else Modifier.clickable { onOpenGroupInfo?.invoke(groupId) ?: viewModel.toggleMembersSheet(true) },
                    ) {
                        val peer = if (groupId == null) uiState.people[username] else null
                        if (peer != null) {
                            PersonAvatar(username = username, person = peer, authToken = uiState.authToken, size = 36.dp)
                        } else {
                            Box(
                                modifier = Modifier.size(36.dp).clip(CircleShape).background(DilarionRedDark),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    displayName.firstOrNull()?.uppercaseChar()?.toString() ?: "?",
                                    color = SurfaceWhite, fontSize = 16.sp, fontWeight = FontWeight.Bold,
                                )
                            }
                        }
                        Spacer(Modifier.width(10.dp))
                        Column {
                            Text(displayName, style = MaterialTheme.typography.titleMedium, color = SurfaceWhite, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            // Under the name: what they wrote in their bio, else
                            // their job title. Groups show how many people are in it.
                            val subtitle = when {
                                groupId == null && uiState.peerTyping -> "typing…"
                                groupId == null -> peer?.bio?.takeIf { it.isNotBlank() } ?: peer?.jobTitle?.takeIf { it.isNotBlank() }
                                uiState.groupMembers.isNotEmpty() -> "${uiState.groupMembers.size} members"
                                else -> null
                            }
                            if (subtitle != null) {
                                Text(
                                    subtitle, fontSize = 11.sp, color = SurfaceWhite.copy(alpha = 0.8f),
                                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                },
                actions = {
                    IconButton(onClick = {
                        if (viewModel.requireMasterTokenSet()) unlockTarget = "copilot_summarize"
                    }) {
                        Icon(Icons.Default.AutoAwesome, "Summarize thread", tint = SurfaceWhite)
                    }
                    if (groupId == null && onCall != null) {
                        IconButton(onClick = { onCall(username) }) {
                            Icon(Icons.Default.Call, "Call", tint = SurfaceWhite)
                        }
                    }
                    if (groupId != null && onGroupCall != null) {
                        IconButton(onClick = { onGroupCall(groupId, displayName, "video") }) {
                            Icon(Icons.Default.Videocam, "Group video call", tint = SurfaceWhite)
                        }
                        IconButton(onClick = { onGroupCall(groupId, displayName, "voice") }) {
                            Icon(Icons.Default.Call, "Group voice call", tint = SurfaceWhite)
                        }
                    }
                    if (groupId != null) {
                        IconButton(onClick = { onOpenGroupInfo?.invoke(groupId) ?: viewModel.toggleMembersSheet(true) }) {
                            Icon(Icons.Default.Info, "Group info", tint = SurfaceWhite)
                        }
                    }
                    Box {
                        IconButton(onClick = { viewModel.toggleChatMenu(true) }) {
                            Icon(Icons.Default.MoreVert, "Chat options", tint = SurfaceWhite)
                        }
                        DropdownMenu(
                            expanded = uiState.showChatMenu,
                            onDismissRequest = { viewModel.toggleChatMenu(false) },
                        ) {
                            val cs = uiState.chatSettings
                            DropdownMenuItem(
                                text = { Text(if (cs?.isArchived == true) "Unarchive chat" else "Archive chat") },
                                onClick = { viewModel.toggleArchive(); viewModel.toggleChatMenu(false) },
                            )
                            DropdownMenuItem(
                                text = { Text(if (cs?.isMuted == true) "Unmute notifications" else "Mute notifications") },
                                onClick = { viewModel.toggleMute(); viewModel.toggleChatMenu(false) },
                            )
                            DropdownMenuItem(
                                text = { Text(if (cs?.isLocked == true) "Unlock chat" else "Lock chat") },
                                onClick = { viewModel.toggleLock(); viewModel.toggleChatMenu(false) },
                            )
                            DropdownMenuItem(
                                text = { Text("Delete chat", color = DilarionRed) },
                                onClick = {
                                    viewModel.toggleChatMenu(false)
                                    viewModel.deleteChatForMe { onBack() }
                                },
                            )
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = DilarionRed),
            )
        },
        containerColor = Color.Transparent,
    ) { innerPadding ->
        Box(modifier = Modifier.fillMaxSize()) {
            Image(
                painter = painterResource(R.drawable.chat_bg),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
                alpha = 0.45f,
            )
        Column(
            modifier = Modifier.fillMaxSize().padding(innerPadding).imePadding(),
        ) {
            LazyColumn(
                state = listState,
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (uiState.isLoading) {
                    item {
                        Box(Modifier.fillParentMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = DilarionRed)
                        }
                    }
                } else {
                    itemsIndexed(
                        combinedItems,
                        key = { _, item ->
                            when (item) {
                                is ChatItem.TextMessage -> "msg_${item.message.id}"
                                is ChatItem.MediaMessage -> "media_${item.item.mediaId}"
                                is ChatItem.Pending -> "pending_${item.upload.id}"
                            }
                        }
                    ) { index, item ->
                        val curTs = when (item) {
                            is ChatItem.TextMessage -> item.message.timestamp
                            is ChatItem.MediaMessage -> item.item.timestamp
                            is ChatItem.Pending -> item.upload.timestamp
                        }
                        val prevTs = if (index > 0) when (val prev = combinedItems[index - 1]) {
                            is ChatItem.TextMessage -> prev.message.timestamp
                            is ChatItem.MediaMessage -> prev.item.timestamp
                            is ChatItem.Pending -> prev.upload.timestamp
                        } else null
                        val showSep = curTs != null && (index == 0 || prevTs == null || !isSameDay(curTs, prevTs))
                        if (showSep && curTs != null) DateSeparator(curTs)

                        when (item) {
                            is ChatItem.TextMessage -> {
                                val message = item.message
                                val isMine = message.sender != null && message.sender == uiState.currentUsername
                                LaunchedEffect(message.id) {
                                    if (!message.read && !isMine) viewModel.markRead(message.id)
                                }
                                MessageBubble(
                                    message = message,
                                    isMine = isMine,
                                    decryptedText = uiState.decryptedTexts[message.id],
                                    onTapLocked = { unlockTarget = "msg_${message.id}" },
                                    currentUsername = uiState.currentUsername,
                                    isGroup = groupId != null,
                                    senderName = if (groupId != null && !isMine) message.sender else null,
                                    senderPerson = if (groupId != null && !isMine) uiState.people[message.sender] else null,
                                    authToken = uiState.authToken,
                                    replyToMsg = message.replyToMessageId?.let { rid -> uiState.messages.find { it.id == rid } },
                                    onReact = { emoji -> viewModel.toggleReaction(message.id, emoji) },
                                    onReply = { viewModel.setReplyTarget(message) },
                                    onForward = { viewModel.setForwardTarget(message) },
                                    onPinToggle = { viewModel.togglePin(message) },
                                    onStar = { viewModel.toggleStar(message) },
                                    isStarred = uiState.starredIds.contains(message.id),
                                    onTranslate = { text -> translateTargetText = text },
                                    onEdit = {
                                        viewModel.startEdit(
                                            message,
                                            onReady = { plaintext -> inputText = plaintext },
                                            onFail = { },
                                        )
                                    },
                                    onDelete = { deleteTarget = message },
                                    onJoinGroupCall = { confId, gId, gName, type ->
                                        onJoinGroupCall?.invoke(confId, gId, gName, type, message.sender ?: "")
                                    },
                                    onJoinMeeting = onJoinMeeting,
                                    onJoinScheduledMeeting = onJoinScheduledMeeting,
                                )
                            }
                            is ChatItem.MediaMessage -> {
                                val mediaItem = item.item
                                val isMine = mediaItem.sender != null && mediaItem.sender == uiState.currentUsername
                                val isVoice = isVoiceMedia(mediaItem)
                                val isDocument = isDocumentMedia(mediaItem)
                                val mediaUnlocked = uiState.unlockedIds.contains("media_${mediaItem.mediaId}")
                                if (isDocument) {
                                    DocumentBubble(
                                        isMine = isMine,
                                        timestamp = mediaItem.timestamp,
                                        isUnlocked = mediaUnlocked,
                                        onOpen = { viewModel.openDocument(mediaItem.mediaId) },
                                        onLockTap = { unlockTarget = "media_${mediaItem.mediaId}" },
                                    )
                                } else {
                                    val isVideo = isVideoMedia(mediaItem)
                                    // Decoy-first: the still photo loads immediately regardless of
                                    // unlock state (it's the same thing anyone would see, no gate) —
                                    // only the real file behind it waits for mediaUnlocked.
                                    val imgKey = "${if (mediaUnlocked) "imgreal" else "imgdecoy"}_${mediaItem.mediaId}"
                                    val localPath = uiState.localFilePaths[imgKey]
                                    if (!isVoice && localPath == null) {
                                        LaunchedEffect(mediaItem.mediaId, mediaUnlocked) {
                                            viewModel.downloadImageForDisplay(mediaItem.mediaId, context)
                                        }
                                    }
                                    val isThisPlaying = uiState.playingMediaId == mediaItem.mediaId
                                    // Prefer the real waveform once it's actually been fetched (the
                                    // user played it for real at least once); until then, the
                                    // pre-fetched decoy stands in — same as what tapping would show.
                                    val voiceWaveform = uiState.waveforms["real_${mediaItem.mediaId}"]
                                        ?: uiState.waveforms["fake_${mediaItem.mediaId}"]
                                    if (isVoice) {
                                        LaunchedEffect(mediaItem.mediaId) {
                                            viewModel.prefetchVoicePreview(mediaItem.mediaId, context)
                                        }
                                    }
                                    MediaBubble(
                                        item = mediaItem,
                                        isMine = isMine,
                                        isVoice = isVoice,
                                        isVideo = isVideo,
                                        isUnlocked = mediaUnlocked,
                                        isPlaying = isThisPlaying,
                                        localImagePath = if (!isVoice) localPath else null,
                                        waveform = voiceWaveform?.bars,
                                        positionMs = if (isThisPlaying) uiState.playbackPositionMs else 0,
                                        durationMs = voiceWaveform?.durationMs ?: 0,
                                        speed = uiState.playbackSpeed,
                                        onPlayTap = {
                                            if (isThisPlaying) {
                                                viewModel.stopPlayback()
                                            } else {
                                                viewModel.playMedia(mediaItem.mediaId, mediaUnlocked, context)
                                            }
                                        },
                                        onSeek = { ms -> if (isThisPlaying) viewModel.seekVoice(ms) },
                                        onSpeedTap = { viewModel.cyclePlaybackSpeed() },
                                        onImageTap = { path -> if (mediaUnlocked && isVideo) videoViewerPath = path else viewerImagePath = path },
                                        onLockTap = { unlockTarget = "media_${mediaItem.mediaId}" },
                                        onTranscribeTap = { viewModel.transcribeVoiceNote(mediaItem.mediaId, mediaUnlocked) },
                                    )
                                }
                            }
                            is ChatItem.Pending -> PendingUploadBubble(item.upload)
                        }
                    }
                }
            }

            // Input area
            Surface(color = SurfaceWhite, shadowElevation = 4.dp) {
                if (uiState.isRecording) {
                    RecordingRow(
                        seconds = uiState.recordingSeconds,
                        onCancel = { viewModel.cancelRecording() },
                        onSend = { viewModel.stopAndSendRecording() },
                    )
                } else {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.Bottom,
                    ) {
                        // Attach button
                        if (groupId == null) {
                            IconButton(
                                onClick = { imagePicker.launch("*/*") },
                                modifier = Modifier.size(44.dp),
                            ) {
                                Icon(Icons.Default.AttachFile, "Attach", tint = TextSecondary)
                            }
                        }
                        IconButton(
                            onClick = { viewModel.toggleMediaPicker(true) },
                            modifier = Modifier.size(44.dp),
                        ) {
                            Icon(Icons.Default.EmojiEmotions, "Emoji, GIFs & stickers", tint = TextSecondary)
                        }
                        IconButton(
                            onClick = {
                                if (viewModel.requireMasterTokenSet()) unlockTarget = "copilot_suggest"
                            },
                            enabled = !uiState.suggestLoading,
                            modifier = Modifier.size(44.dp),
                        ) {
                            Icon(Icons.Default.AutoAwesome, "Suggest a reply", tint = TextSecondary)
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            if (uiState.suggestLoading || uiState.replySuggestions != null) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    if (uiState.suggestLoading) {
                                        Text("Copilot is drafting replies…", color = TextSecondary, fontSize = 12.sp)
                                    } else {
                                        androidx.compose.foundation.lazy.LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.weight(1f)) {
                                            items(uiState.replySuggestions ?: emptyList()) { s ->
                                                Surface(
                                                    shape = RoundedCornerShape(14.dp),
                                                    color = Color(0xFF1A1A1A),
                                                    border = androidx.compose.foundation.BorderStroke(1.dp, BorderGrey),
                                                    modifier = Modifier.clickable { inputText = s; viewModel.clearReplySuggestions() },
                                                ) {
                                                    Text(s, color = SurfaceWhite, fontSize = 12.sp, maxLines = 1, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
                                                }
                                            }
                                        }
                                        IconButton(onClick = { viewModel.clearReplySuggestions() }, modifier = Modifier.size(20.dp)) {
                                            Icon(Icons.Default.Close, null, tint = TextSecondary, modifier = Modifier.size(14.dp))
                                        }
                                    }
                                }
                            }
                            // @mention dropdown
                            val mentionQuery = uiState.mentionQuery
                            if (groupId != null && mentionQuery != null) {
                                val filtered = uiState.groupMembers.filter {
                                    it.username != uiState.currentUsername &&
                                    it.username.contains(mentionQuery, ignoreCase = true)
                                }
                                if (filtered.isNotEmpty()) {
                                    Surface(
                                        shape = RoundedCornerShape(12.dp),
                                        color = Color(0xFF1A1A1A),
                                        shadowElevation = 8.dp,
                                        modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
                                    ) {
                                        Column {
                                            filtered.forEach { member ->
                                                Row(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .clickable {
                                                            viewModel.setTaggedUser(member.username)
                                                            inputText = inputText.replace(Regex("@\\w*$"), "")
                                                        }
                                                        .padding(horizontal = 14.dp, vertical = 10.dp),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                ) {
                                                    Text("@", color = Color(0xFFA78BFA), fontWeight = FontWeight.Bold, fontSize = 12.sp)
                                                    Text(member.username, color = Color(0xFFF1F5F9), fontSize = 14.sp)
                                                    Spacer(Modifier.weight(1f))
                                                    Text(member.role, color = TextSecondary, fontSize = 11.sp)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            // Reply / edit banner
                            if (uiState.replyTarget != null || uiState.editingMessage != null) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(bottom = 6.dp)
                                        .background(Color(0xFF1A1A1A), RoundedCornerShape(8.dp))
                                        .padding(horizontal = 10.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            if (uiState.editingMessage != null) "Editing message" else "Replying to ${uiState.replyTarget?.sender}",
                                            color = DilarionRed, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                                        )
                                        uiState.replyTarget?.let {
                                            Text(it.decoyContent ?: "…", color = TextSecondary, fontSize = 12.sp, maxLines = 1)
                                        }
                                    }
                                    IconButton(onClick = { viewModel.cancelComposerAction(); inputText = "" }, modifier = Modifier.size(20.dp)) {
                                        Icon(Icons.Default.Close, null, tint = TextSecondary, modifier = Modifier.size(14.dp))
                                    }
                                }
                            }
                            // Tagged chip
                            if (uiState.taggedUser != null) {
                                Row(
                                    modifier = Modifier.padding(bottom = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Surface(
                                        color = Color(0xFF1E1A2E),
                                        shape = RoundedCornerShape(8.dp),
                                        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF4C1D95)),
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                                        ) {
                                            Text("Private → @${uiState.taggedUser}", color = Color(0xFFA78BFA), fontSize = 12.sp, fontWeight = FontWeight.Medium)
                                        }
                                    }
                                    IconButton(onClick = { viewModel.setTaggedUser(null) }, modifier = Modifier.size(20.dp)) {
                                        Icon(Icons.Default.Close, null, tint = TextSecondary, modifier = Modifier.size(14.dp))
                                    }
                                }
                            }
                            OutlinedTextField(
                                value = inputText,
                                onValueChange = { v ->
                                    inputText = v
                                    viewModel.onInputChanged(v)
                                    if (groupId != null) {
                                        val match = Regex("@(\\w*)$").find(v)
                                        viewModel.setMentionQuery(match?.groupValues?.get(1)?.lowercase())
                                    }
                                },
                                placeholder = {
                                    Text(
                                        if (uiState.taggedUser != null) "Private to @${uiState.taggedUser}…" else if (groupId != null) "Message or @ to tag…" else "Message",
                                        color = TextSecondary,
                                    )
                                },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(24.dp),
                                maxLines = 5,
                                colors = OutlinedTextFieldDefaults.colors(
                                    focusedBorderColor = if (uiState.taggedUser != null) Color(0xFF7C3AED) else DilarionRed,
                                    unfocusedBorderColor = if (uiState.taggedUser != null) Color(0xFF4C1D95) else BorderGrey,
                                ),
                            )
                        }
                        Spacer(Modifier.width(6.dp))
                        if (inputText.isNotBlank()) {
                            IconButton(
                                onClick = { viewModel.sendMessage(inputText); inputText = ""; viewModel.setMentionQuery(null) },
                                enabled = !uiState.isSending,
                                modifier = Modifier.size(48.dp).clip(CircleShape).background(DilarionRed),
                            ) {
                                if (uiState.isSending) {
                                    CircularProgressIndicator(Modifier.size(20.dp), color = SurfaceWhite, strokeWidth = 2.dp)
                                } else {
                                    Icon(Icons.Default.Send, "Send", tint = SurfaceWhite)
                                }
                            }
                        } else if (groupId == null) {
                            IconButton(
                                onClick = { audioPermission.launch(Manifest.permission.RECORD_AUDIO) },
                                modifier = Modifier.size(48.dp).clip(CircleShape).background(BorderGrey),
                            ) {
                                Icon(Icons.Default.Mic, "Record", tint = TextSecondary)
                            }
                        }
                    }
                    if (uiState.isUploadingMedia) {
                        LinearProgressIndicator(
                            modifier = Modifier.fillMaxWidth(),
                            color = DilarionRed,
                        )
                    }
                }
            }
        }
        } // Box
    }
}

@Composable
private fun RecordingRow(seconds: Int, onCancel: () -> Unit, onSend: () -> Unit) {
    val infiniteTransition = rememberInfiniteTransition(label = "rec")
    val alpha by infiniteTransition.animateFloat(
        initialValue = 1f, targetValue = 0.2f,
        animationSpec = infiniteRepeatable(tween(600), RepeatMode.Reverse),
        label = "dot",
    )
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(10.dp).clip(CircleShape).background(DilarionRed.copy(alpha = alpha)))
        Spacer(Modifier.width(8.dp))
        Text(
            "Recording %02d:%02d".format(seconds / 60, seconds % 60),
            color = TextPrimary,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.weight(1f),
        )
        IconButton(onClick = onCancel) {
            Icon(Icons.Default.Close, "Cancel", tint = TextSecondary)
        }
        IconButton(
            onClick = onSend,
            modifier = Modifier.size(44.dp).clip(CircleShape).background(DilarionRed),
        ) {
            Icon(Icons.Default.Send, "Send", tint = SurfaceWhite)
        }
    }
}

private fun formatVoiceTime(ms: Int): String {
    val totalSec = (ms / 1000).coerceAtLeast(0)
    val m = totalSec / 60
    val s = totalSec % 60
    return "%d:%02d".format(m, s)
}

/**
 * WhatsApp-style voice message: play/pause circle, a waveform built from the
 * actual recording's amplitude (not decorative bars) with a progress-through-
 * waveform scrubber you can drag to seek, elapsed/total duration, a cyclable
 * playback speed pill, and a small avatar-with-mic badge like WhatsApp uses
 * to show whose voice it is. `waveform`/`durationMs` come from whichever of
 * decoy or real audio has actually been fetched — see ChatViewModel's
 * prefetchVoicePreview/ensureWaveform. Locked bubbles still play (the decoy)
 * on tap; the lock only gates the real audio, never whether something plays.
 */
@Composable
private fun VoiceMessageBubble(
    isMine: Boolean,
    isPlaying: Boolean,
    isUnlocked: Boolean,
    sender: String,
    waveform: List<Float>?,
    positionMs: Int,
    durationMs: Int,
    speed: Float,
    onPlayTap: () -> Unit,
    onSeek: (Int) -> Unit,
    onSpeedTap: () -> Unit,
    onLockTap: () -> Unit,
    onTranscribeTap: () -> Unit,
) {
    val bars = waveform ?: List(40) { 0.3f }
    val progress = if (durationMs > 0) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f
    val playedColor = if (isMine) SurfaceWhite else DilarionRed
    val unplayedColor = if (isMine) SurfaceWhite.copy(alpha = 0.4f) else DilarionRed.copy(alpha = 0.3f)

    // No padlock on the bubble — double-tap unlocks the real audio, same
    // gesture as photos and documents, so nothing hints a decoy is playing.
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.watchBlock()
            .combinedClickable(onClick = {}, onDoubleClick = { if (!isUnlocked) onLockTap() })
            .padding(4.dp)
            .widthIn(min = 220.dp),
    ) {
        IconButton(onClick = onPlayTap, modifier = Modifier.size(38.dp)) {
            Box(
                Modifier.size(34.dp).clip(CircleShape).background(if (isMine) SurfaceWhite.copy(alpha = 0.25f) else DilarionRed.copy(alpha = 0.12f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                    "Play",
                    tint = if (isMine) SurfaceWhite else DilarionRed,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
        Spacer(Modifier.width(4.dp))

        Column(Modifier.weight(1f)) {
            var boxWidthPx by remember { mutableStateOf(0f) }
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(28.dp)
                    .onGloballyPositioned { boxWidthPx = it.size.width.toFloat() }
                    .pointerInput(durationMs) {
                        if (durationMs <= 0) return@pointerInput
                        detectTapGestures { offset ->
                            onSeek(((offset.x / boxWidthPx).coerceIn(0f, 1f) * durationMs).toInt())
                        }
                    }
                    .pointerInput(durationMs) {
                        if (durationMs <= 0) return@pointerInput
                        detectDragGestures { change, _ ->
                            onSeek(((change.position.x / boxWidthPx).coerceIn(0f, 1f) * durationMs).toInt())
                        }
                    },
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
                    bars.forEachIndexed { i, amp ->
                        val played = i.toFloat() / bars.size < progress
                        Box(
                            Modifier
                                .weight(1f)
                                .height((6 + amp * 18).dp)
                                .clip(RoundedCornerShape(2.dp))
                                .background(if (played) playedColor else unplayedColor)
                        )
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Text(
                    formatVoiceTime(if (isPlaying || positionMs > 0) positionMs else durationMs),
                    fontSize = 11.sp,
                    color = if (isMine) SurfaceWhite.copy(alpha = 0.85f) else TextSecondary,
                )
                if (durationMs > 0) {
                    Text(
                        "${if (speed == speed.toInt().toFloat()) speed.toInt().toString() else speed.toString()}x",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (isMine) SurfaceWhite.copy(alpha = 0.85f) else TextSecondary,
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .clickable(onClick = onSpeedTap)
                            .padding(horizontal = 4.dp),
                    )
                }
            }
        }

        Spacer(Modifier.width(6.dp))
        Box {
            SenderAvatar(sender)
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .size(14.dp)
                    .clip(CircleShape)
                    .background(if (isMine) ChatBubbleSelf else ChatBubbleOther),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.Mic, null, tint = DilarionRed, modifier = Modifier.size(9.dp))
            }
        }
        Spacer(Modifier.width(2.dp))
        IconButton(onClick = onTranscribeTap, modifier = Modifier.size(24.dp)) {
            Icon(Icons.Default.AutoAwesome, "Transcribe", tint = if (isMine) SurfaceWhite.copy(alpha = 0.85f) else DilarionRed, modifier = Modifier.size(14.dp))
        }
    }
}

@Composable
private fun MediaBubble(
    item: MediaItem,
    isMine: Boolean,
    isVoice: Boolean,
    isVideo: Boolean = false,
    isUnlocked: Boolean,
    isPlaying: Boolean,
    localImagePath: String?,
    waveform: List<Float>?,
    positionMs: Int,
    durationMs: Int,
    speed: Float,
    onPlayTap: () -> Unit,
    onSeek: (Int) -> Unit,
    onSpeedTap: () -> Unit,
    onImageTap: (String) -> Unit,
    onLockTap: () -> Unit,
    onTranscribeTap: () -> Unit = {},
) {
    val bubbleColor = if (isMine) ChatBubbleSelf else ChatBubbleOther
    val bubbleShape = if (isMine) {
        RoundedCornerShape(topStart = 18.dp, topEnd = 4.dp, bottomStart = 18.dp, bottomEnd = 18.dp)
    } else {
        RoundedCornerShape(topStart = 4.dp, topEnd = 18.dp, bottomStart = 18.dp, bottomEnd = 18.dp)
    }

    Row(
        modifier = Modifier.watchBlock().fillMaxWidth(),
        horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 260.dp)
                .clip(bubbleShape)
                .background(bubbleColor)
                .padding(8.dp),
        ) {
            if (isVoice) {
                VoiceMessageBubble(
                    isMine = isMine,
                    isPlaying = isPlaying,
                    isUnlocked = isUnlocked,
                    sender = item.sender ?: "?",
                    waveform = waveform,
                    positionMs = positionMs,
                    durationMs = durationMs,
                    speed = speed,
                    onPlayTap = onPlayTap,
                    onSeek = onSeek,
                    onSpeedTap = onSpeedTap,
                    onLockTap = onLockTap,
                    onTranscribeTap = onTranscribeTap,
                )
            } else {
                // Image/video — decoy-first: a stand-in still photo loads and is
                // shown immediately, same as anyone would see, no token needed.
                // Double-tap (while !isUnlocked) prompts for the real reveal;
                // nothing here may hint a decoy exists until then.
                if (localImagePath != null) {
                    Box {
                        AsyncImage(
                            model = ImageRequest.Builder(LocalContext.current)
                                .data(File(localImagePath))
                                .crossfade(true)
                                .build(),
                            contentDescription = "Image",
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 200.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .combinedClickable(
                                    onClick = { onImageTap(localImagePath) },
                                    onDoubleClick = { if (!isUnlocked) onLockTap() },
                                ),
                            contentScale = ContentScale.Crop,
                        )
                        if (isVideo && (isUnlocked)) {
                            Box(
                                Modifier
                                    .matchParentSize()
                                    .clip(RoundedCornerShape(12.dp)),
                                contentAlignment = Alignment.Center,
                            ) {
                                Box(
                                    Modifier.size(46.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.55f)),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(Icons.Default.PlayArrow, "Play video", tint = Color.White, modifier = Modifier.size(26.dp))
                                }
                            }
                        }
                    }
                } else {
                    // Still loading the decoy (or the real file, once unlocked)
                    Box(
                        Modifier.size(width = 200.dp, height = 140.dp).clip(RoundedCornerShape(12.dp)).background(BorderGrey),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(Modifier.size(24.dp), color = DilarionRed, strokeWidth = 2.dp)
                    }
                }
            }
            Spacer(Modifier.height(2.dp))
            Text(
                formatTimestamp(item.timestamp ?: ""),
                style = MaterialTheme.typography.labelSmall,
                color = TextSecondary,
                modifier = Modifier.align(Alignment.End).padding(end = 4.dp),
            )
        }
    }
}

// ── DocumentBubble ────────────────────────────────────────────────────────────

/**
 * A document attachment. Tapping it always opens something — the generated
 * decoy while locked, the real file once the screen is unlocked — so it must
 * look identical in both states; nothing here may hint that a decoy exists.
 * The small lock icon (matching the voice-note bubble) is the only way to
 * trigger the master-token dialog, kept separate from the open action itself.
 */
@Composable
private fun DocumentBubble(
    isMine: Boolean,
    timestamp: String?,
    isUnlocked: Boolean,
    onOpen: () -> Unit,
    onLockTap: () -> Unit,
) {
    val bubbleColor = if (isMine) ChatBubbleSelf else ChatBubbleOther
    val bubbleShape = if (isMine) {
        RoundedCornerShape(topStart = 18.dp, topEnd = 4.dp, bottomStart = 18.dp, bottomEnd = 18.dp)
    } else {
        RoundedCornerShape(topStart = 4.dp, topEnd = 18.dp, bottomStart = 18.dp, bottomEnd = 18.dp)
    }

    Row(
        modifier = Modifier.watchBlock().fillMaxWidth(),
        horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 260.dp)
                .clip(bubbleShape)
                .background(bubbleColor)
                .padding(8.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .combinedClickable(onClick = onOpen, onDoubleClick = { if (!isUnlocked) onLockTap() })
                    .padding(4.dp),
            ) {
                IconButton(onClick = onOpen, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Default.Description, "Open document", tint = DilarionRed, modifier = Modifier.size(24.dp))
                }
                Spacer(Modifier.width(4.dp))
                Text("Tap to open", style = MaterialTheme.typography.bodySmall, color = TextSecondary, modifier = Modifier.weight(1f))
            }
            Spacer(Modifier.height(2.dp))
            Text(
                formatTimestamp(timestamp ?: ""),
                style = MaterialTheme.typography.labelSmall,
                color = TextSecondary,
                modifier = Modifier.align(Alignment.End).padding(end = 4.dp),
            )
        }
    }
}

// WhatsApp-style optimistic "sending…" bubble — appears the instant an
// upload starts, in the exact spot the real bubble will land.
@Composable
private fun PendingUploadBubble(upload: PendingUpload) {
    val bubbleShape = RoundedCornerShape(topStart = 18.dp, topEnd = 4.dp, bottomStart = 18.dp, bottomEnd = 18.dp)
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .widthIn(min = 160.dp, max = 240.dp)
                .clip(bubbleShape)
                .background(ChatBubbleSelf.copy(alpha = 0.6f))
                .padding(8.dp),
        ) {
            val icon = when (upload.kind) {
                PendingUploadKind.IMAGE -> Icons.Default.Image
                PendingUploadKind.DOCUMENT -> Icons.Default.Description
                PendingUploadKind.VOICE -> Icons.Default.GraphicEq
            }
            Icon(icon, null, tint = TextSecondary, modifier = Modifier.size(28.dp))
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(upload.filename, style = MaterialTheme.typography.bodySmall, color = TextPrimary, maxLines = 1)
                Text("Sending…", style = MaterialTheme.typography.labelSmall, color = TextSecondary)
            }
            Spacer(Modifier.width(8.dp))
            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = DilarionRed)
        }
    }
}

// ── Document viewer (in-app, no disk) ────────────────────────────────────────

/**
 * Renders a PDF from an in-memory byte array — shown in-app, never handed to an
 * external viewer. android.graphics.pdf.PdfRenderer requires a seekable file
 * descriptor (a plain in-memory pipe isn't seekable, so that's not an option),
 * so this opens a fd on a temp file and unlinks it immediately — the open fd
 * keeps the data readable for PdfRenderer, but no path to it exists on disk
 * beyond the instant between create and delete, so nothing else (other apps,
 * a file browser, a crash dump) can ever see or open it.
 */
@Composable
private fun DocumentViewerDialog(bytes: ByteArray, onDismiss: () -> Unit, onAsk: ((String) -> Unit)? = null) {
    val context = LocalContext.current
    var preview by remember { mutableStateOf<DocPreview?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var showAskDialog by remember { mutableStateOf(false) }

    LaunchedEffect(bytes) {
        val result = withContext(Dispatchers.IO) { runCatching { buildDocPreview(context, bytes) } }
        result.onSuccess { preview = it }.onFailure {
            error = if (it is OutOfMemoryError) "This document is too large to preview on this phone. Open it on Dilarion desktop."
            else it.toUserMessage("Couldn't open this document. Please try again.")
        }
        loading = false
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.watchBlock().fillMaxSize().background(Color(0xFF1C1C1E))) {
            when {
                loading -> CircularProgressIndicator(Modifier.align(Alignment.Center), color = SurfaceWhite)
                error != null -> Text(error ?: "", color = Color(0xFFEF4444), modifier = Modifier.align(Alignment.Center).padding(24.dp))
                else -> when (val p = preview) {
                    is DocPreview.Pages -> LazyColumn(
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(p.pages) { bmp ->
                            Image(
                                bitmap = bmp.asImageBitmap(),
                                contentDescription = "Document page",
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)),
                                contentScale = ContentScale.FillWidth,
                            )
                        }
                        if (p.shown < p.total) item {
                            Text(
                                "Showing the first ${p.shown} of ${p.total} pages. Open it on Dilarion desktop for the rest.",
                                color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.fillMaxWidth().padding(12.dp), textAlign = TextAlign.Center,
                            )
                        }
                    }
                    is DocPreview.Text -> Column(
                        Modifier.fillMaxSize().statusBarsPadding().padding(top = 64.dp, start = 12.dp, end = 12.dp, bottom = 12.dp)
                    ) {
                        Text(p.label, color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(bottom = 8.dp))
                        Column(
                            Modifier.fillMaxSize().clip(RoundedCornerShape(8.dp)).background(Color.White)
                                .verticalScroll(rememberScrollState()).padding(16.dp)
                        ) {
                            Text(p.text, color = Color(0xFF1B2733), style = MaterialTheme.typography.bodyMedium)
                            if (p.truncated) Text("… preview shortened. Open it on Dilarion desktop for the full document.",
                                color = Color(0xFF6B7785), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 12.dp))
                        }
                    }
                    is DocPreview.Unsupported -> Text(p.message, color = Color.White, textAlign = TextAlign.Center,
                        modifier = Modifier.align(Alignment.Center).padding(24.dp))
                    null -> Unit
                }
            }
            IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .statusBarsPadding()
                    .padding(12.dp)
                    .background(Color.White.copy(alpha = 0.15f), CircleShape),
            ) {
                Icon(Icons.Default.Close, "Close", tint = Color.White)
            }
            if (onAsk != null) {
                IconButton(
                    onClick = { showAskDialog = true },
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .statusBarsPadding()
                        .padding(12.dp)
                        .background(Color.White.copy(alpha = 0.15f), CircleShape),
                ) {
                    Icon(Icons.Default.AutoAwesome, "Ask about this document", tint = Color.White)
                }
            }
        }
    }

    if (showAskDialog && onAsk != null) {
        var question by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAskDialog = false },
            icon = { Icon(Icons.Default.AutoAwesome, null, tint = DilarionRed) },
            title = { Text("Ask about this document", textAlign = TextAlign.Center) },
            text = {
                OutlinedTextField(
                    value = question,
                    onValueChange = { question = it },
                    placeholder = { Text("Your question") },
                    modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = DilarionRed),
                )
            },
            confirmButton = {
                Button(
                    onClick = { onAsk(question); showAskDialog = false },
                    enabled = question.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = DilarionRed),
                ) { Text("Ask") }
            },
            dismissButton = { TextButton(onClick = { showAskDialog = false }) { Text("Cancel") } },
        )
    }
}

// ── Full-screen image viewer (WhatsApp-style) ────────────────────────────────

@Composable
private fun FullScreenImageViewer(imagePath: String, onDismiss: () -> Unit) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        var scale by remember { mutableFloatStateOf(1f) }
        var offset by remember { mutableStateOf(Offset.Zero) }

        Box(
            Modifier.watchBlock()
                .fillMaxSize()
                .background(Color.Black)
                .pointerInput(Unit) {
                    detectTransformGestures { _, pan, zoom, _ ->
                        scale = (scale * zoom).coerceIn(1f, 5f)
                        offset = if (scale > 1f) offset + pan else Offset.Zero
                    }
                }
                .pointerInput(Unit) {
                    detectTapGestures(
                        onDoubleTap = {
                            if (scale > 1f) { scale = 1f; offset = Offset.Zero }
                            else scale = 2.5f
                        },
                    )
                },
            contentAlignment = Alignment.Center,
        ) {
            AsyncImage(
                model = ImageRequest.Builder(LocalContext.current)
                    .data(File(imagePath))
                    .build(),
                contentDescription = "Image",
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer(
                        scaleX = scale,
                        scaleY = scale,
                        translationX = offset.x,
                        translationY = offset.y,
                    ),
                contentScale = ContentScale.Fit,
            )
            IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .statusBarsPadding()
                    .padding(12.dp)
                    .background(Color.White.copy(alpha = 0.15f), CircleShape),
            ) {
                Icon(Icons.Default.Close, "Close", tint = Color.White)
            }
        }
    }
}

// ── Full-screen video viewer ──────────────────────────────────────────────────
// Android's built-in VideoView — no new player-library dependency needed for
// a one-shot "play the file that's already on disk" viewer.

@Composable
private fun FullScreenVideoViewer(videoPath: String, onDismiss: () -> Unit) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(Modifier.watchBlock().fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            androidx.compose.ui.viewinterop.AndroidView(
                factory = { ctx ->
                    android.widget.VideoView(ctx).apply {
                        setVideoURI(android.net.Uri.fromFile(File(videoPath)))
                        setOnPreparedListener { it.isLooping = false; start() }
                        setMediaController(android.widget.MediaController(ctx).also { it.setAnchorView(this) })
                    }
                },
                modifier = Modifier.fillMaxSize(),
            )
            IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .statusBarsPadding()
                    .padding(12.dp)
                    .background(Color.White.copy(alpha = 0.15f), CircleShape),
            ) {
                Icon(Icons.Default.Close, "Close", tint = Color.White)
            }
        }
    }
}

@Composable
private fun UnlockDialog(
    error: String?,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var token by remember { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Default.Key, null, tint = DilarionRed) },
        title = { Text("Enter Master Token", textAlign = TextAlign.Center) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Enter your master token to reveal real message content.",
                    style = MaterialTheme.typography.bodySmall,
                    color = TextSecondary,
                )
                OutlinedTextField(
                    value = token,
                    onValueChange = { token = it },
                    label = { Text("Master Token") },
                    leadingIcon = { Icon(Icons.Default.Key, null, tint = DilarionRed) },
                    trailingIcon = {
                        IconButton(onClick = { visible = !visible }) {
                            Icon(if (visible) Icons.Default.VisibilityOff else Icons.Default.Visibility, null)
                        }
                    },
                    visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = DilarionRed),
                    modifier = Modifier.fillMaxWidth(),
                    isError = error != null,
                    supportingText = error?.let { { Text(it, color = MaterialTheme.colorScheme.error) } },
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm(token) },
                enabled = token.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = DilarionRed),
            ) { Text("Unlock") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Shared "thinking… / error / content" popup for one-shot copilot actions
 * (summarize, translate, document Q&A, transcribe) — one dialog reused
 * instead of four near-identical ones. */
@Composable
private fun CopilotResultDialog(result: CopilotResultUi, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Default.AutoAwesome, null, tint = DilarionRed) },
        title = { Text(result.title, textAlign = TextAlign.Center) },
        text = {
            when {
                result.loading -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = DilarionRed)
                    Text("Thinking…", color = TextSecondary)
                }
                result.error != null -> Text(result.error, color = Color(0xFFEF4444))
                else -> Text(result.content ?: "", style = MaterialTheme.typography.bodyMedium)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

@Composable
private fun TranslateLanguageDialog(onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    var lang by remember { mutableStateOf("English") }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Default.AutoAwesome, null, tint = DilarionRed) },
        title = { Text("Translate to which language?", textAlign = TextAlign.Center) },
        text = {
            OutlinedTextField(
                value = lang,
                onValueChange = { lang = it },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = DilarionRed),
                modifier = Modifier.fillMaxWidth(),
            )
        },
        confirmButton = {
            Button(onClick = { onConfirm(lang) }, enabled = lang.isNotBlank(), colors = ButtonDefaults.buttonColors(containerColor = DilarionRed)) { Text("Translate") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun DecoyKindDialog(
    onPick: (String?) -> Unit,
    onDismiss: () -> Unit,
    title: String = "Decoy for this file",
    kinds: List<Pair<String, String>> = DECOY_KIND_LABELS,
    defaultLabel: String = "Random",
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(if (kinds === DECOY_KIND_LABELS) Icons.Default.Description else Icons.Default.Image, null, tint = DilarionRed) },
        title = { Text(title, textAlign = TextAlign.Center) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                kinds.forEach { (kind, label) ->
                    TextButton(onClick = { onPick(kind) }, modifier = Modifier.fillMaxWidth()) {
                        Text(label, modifier = Modifier.weight(1f), textAlign = TextAlign.Start)
                    }
                }
                TextButton(onClick = { onPick(null) }, modifier = Modifier.fillMaxWidth()) {
                    Text(defaultLabel, modifier = Modifier.weight(1f), textAlign = TextAlign.Start)
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

private val AVATAR_COLORS = listOf(
    Color(0xFF7C3AED), Color(0xFF0891B2), Color(0xFF059669),
    Color(0xFFD97706), Color(0xFFC0392B), Color(0xFFDB2777),
)

private fun avatarColorFor(username: String): Color =
    AVATAR_COLORS[username.hashCode().mod(AVATAR_COLORS.size).let { if (it < 0) it + AVATAR_COLORS.size else it }]

private fun usernameInitials(name: String): String =
    name.split(Regex("[\\s_\\-]+"))
        .filter { it.isNotEmpty() }
        .take(2)
        .joinToString("") { it[0].uppercase() }
        .ifEmpty { name.take(2).uppercase() }

/** First word of their full name, else the username. */
private fun firstNameOf(person: com.dilarion.app.data.model.UserInfo?, username: String): String =
    person?.fullName?.trim()?.split(Regex("\\s+"))?.firstOrNull()?.takeIf { it.isNotBlank() } ?: username

/** Their profile photo when they have one, else their initial on a colour. */
@Composable
private fun PersonAvatar(
    username: String,
    person: com.dilarion.app.data.model.UserInfo?,
    authToken: String?,
    size: androidx.compose.ui.unit.Dp,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val initial = firstNameOf(person, username).firstOrNull()?.uppercaseChar()?.toString() ?: "?"
    Box(
        modifier = Modifier.size(size).clip(CircleShape).background(avatarColorFor(username)),
        contentAlignment = Alignment.Center,
    ) {
        Text(initial, color = Color.White, fontSize = (size.value * 0.4f).sp, fontWeight = FontWeight.Bold)
        if (person?.hasProfilePicture == true && authToken != null) {
            val request = remember(username, authToken) {
                ImageRequest.Builder(context)
                    .data("${com.dilarion.app.BuildConfig.BASE_URL}users/$username/profile-picture")
                    .addHeader("Authorization", "Bearer $authToken")
                    .crossfade(true)
                    .build()
            }
            AsyncImage(
                model = request,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

@Composable
private fun SenderAvatar(username: String) {
    Box(
        modifier = Modifier
            .size(32.dp)
            .clip(CircleShape)
            .background(avatarColorFor(username)),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            usernameInitials(username),
            color = Color.White,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

private val CHAT_REACTION_EMOJIS = listOf("👍", "❤️", "😂", "😮", "😢", "🙏")

@Composable
private fun ChatReactionPills(reactions: List<com.dilarion.app.data.model.MessageReaction>?, onToggle: (String) -> Unit) {
    if (reactions.isNullOrEmpty()) return
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(top = 4.dp)) {
        reactions.forEach { r ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (r.reactedByMe) DilarionRed else Color(0xFF2A2A32))
                    .clickable { onToggle(r.emoji) }
                    .padding(horizontal = 7.dp, vertical = 1.dp),
            ) {
                Text(r.emoji, fontSize = 12.sp)
                Spacer(Modifier.width(3.dp))
                Text("${r.count}", fontSize = 11.sp, color = SurfaceWhite)
            }
        }
    }
}

/** Real icon for every action except the reaction choices themselves, which
 * stay actual emoji — matches WhatsApp: the row of emoji is emoji, the menu
 * wrapping it is icons. Long-press shows the reaction row and the menu list
 * together (WhatsApp's mobile pattern), unlike a hover-only chevron trigger
 * which wouldn't make sense on touch. */
@Composable
private fun MessageActionsPopup(
    isMine: Boolean,
    isPinned: Boolean,
    isStarred: Boolean,
    onDismiss: () -> Unit,
    onReact: (String) -> Unit,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onCopy: () -> Unit,
    onInfo: () -> Unit,
    onPinToggle: () -> Unit,
    onStarToggle: () -> Unit,
    onEdit: (() -> Unit)?,
    onDelete: (() -> Unit)?,
    onTranslate: (() -> Unit)?,
) {
    androidx.compose.ui.window.Popup(
        alignment = Alignment.Center,
        onDismissRequest = onDismiss,
        properties = androidx.compose.ui.window.PopupProperties(focusable = true),
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            // Reaction row
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(24.dp))
                    .background(Color(0xFF2A2A32))
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                CHAT_REACTION_EMOJIS.forEach { e ->
                    Text(
                        e, fontSize = 20.sp,
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .clickable { onReact(e); onDismiss() }
                            .padding(6.dp),
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
            // Action list
            Column(
                modifier = Modifier
                    .width(200.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0xFF1E1E24)),
            ) {
                ActionRow(Icons.Default.Reply, "Reply") { onReply(); onDismiss() }
                ActionRow(Icons.Default.Forward, "Forward") { onForward(); onDismiss() }
                ActionRow(Icons.Default.ContentCopy, "Copy") { onCopy(); onDismiss() }
                if (onTranslate != null) ActionRow(Icons.Default.AutoAwesome, "Translate") { onTranslate(); onDismiss() }
                ActionRow(Icons.Default.Info, "Info") { onInfo(); onDismiss() }
                ActionRow(if (isStarred) Icons.Default.Star else Icons.Default.StarBorder, if (isStarred) "Unstar" else "Star") { onStarToggle(); onDismiss() }
                ActionRow(Icons.Default.PushPin, if (isPinned) "Unpin" else "Pin") { onPinToggle(); onDismiss() }
                if (isMine && onEdit != null) ActionRow(Icons.Default.Edit, "Edit") { onEdit(); onDismiss() }
                if (onDelete != null) ActionRow(Icons.Default.Delete, "Delete", danger = true) { onDelete(); onDismiss() }
            }
        }
    }
}

@Composable
private fun ActionRow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, danger: Boolean = false, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(icon, null, tint = if (danger) Color(0xFFEF4444) else SurfaceWhite, modifier = Modifier.size(19.dp))
        Text(label, color = if (danger) Color(0xFFEF4444) else SurfaceWhite, fontSize = 14.sp)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MessageBubble(
    message: Message,
    isMine: Boolean,
    decryptedText: String?,
    onTapLocked: () -> Unit,
    currentUsername: String = "",
    isGroup: Boolean = false,
    senderName: String? = null,
    senderPerson: com.dilarion.app.data.model.UserInfo? = null,
    authToken: String? = null,
    replyToMsg: Message? = null,
    onReact: (String) -> Unit = {},
    onReply: () -> Unit = {},
    onForward: () -> Unit = {},
    onPinToggle: () -> Unit = {},
    onStar: () -> Unit = {},
    onEdit: () -> Unit = {},
    onDelete: () -> Unit = {},
    onTranslate: ((String) -> Unit)? = null,
    isStarred: Boolean = false,
    onJoinGroupCall: ((conferenceId: Int, groupId: Int, groupName: String, callType: String) -> Unit)? = null,
    onJoinMeeting: ((conferenceId: Int, invitedBy: String) -> Unit)? = null,
    onJoinScheduledMeeting: ((joinCode: String, title: String?) -> Unit)? = null,
) {
    // System cards (meeting invites, group calls, recordings, notes) carry a
    // JSON payload, not chat text. Never fall through to the text bubble, or
    // the raw JSON shows in the thread.
    if (message.contentType in SYSTEM_CARD_TYPES && !message.isDeleted) {
        val card = remember(message.content) {
            runCatching { org.json.JSONObject(message.content ?: "") }.getOrNull()
        }
        val sender = message.sender ?: ""
        when (card?.optString("kind")) {
            "group_call" -> GroupCallCard(
                isMine = isMine,
                isVideo = card.optString("call_type") == "video",
                startedBy = sender,
                onJoin = {
                    onJoinGroupCall?.invoke(
                        card.optInt("conference_id"),
                        card.optInt("group_id"),
                        card.optString("group_name", "Group"),
                        if (card.optString("call_type") == "video") "video" else "voice",
                    )
                },
            )
            "instant" -> MeetingInviteCard(
                isMine = isMine,
                title = card.optString("title").takeIf { it.isNotBlank() && it != "null" } ?: "Instant meeting",
                subtitle = if (isMine) "You started a meeting" else "Started by $sender",
                onJoin = card.optInt("conference_id", -1).takeIf { it > 0 }
                    ?.let { confId -> { onJoinMeeting?.invoke(confId, sender) } },
            )
            "scheduled" -> {
                val code = card.optString("join_code").takeIf { it.isNotBlank() && it != "null" }
                val cardTitle = card.optString("title").takeIf { it.isNotBlank() && it != "null" }
                val whenText = meetingStartText(card.optString("scheduled_at"))
                val host = card.optString("host_username").takeIf { it.isNotBlank() && it != "null" } ?: sender
                val link = code?.let { com.dilarion.app.utils.MeetingLinks.linkFor(it, card.optString("join_url")) }
                val forWhen = if (whenText.isNotBlank()) " for $whenText" else ""
                MeetingInviteCard(
                    isMine = isMine,
                    title = cardTitle ?: "Scheduled meeting",
                    subtitle = meetingRange(card.optString("scheduled_at"), card.optInt("duration_minutes", 0)),
                    onJoin = code?.let { c -> { onJoinScheduledMeeting?.invoke(c, cardTitle) } },
                    link = link,
                    linkIntro = if (isMine) "You scheduled this meeting$forWhen. Share this link to invite others:"
                        else "$host scheduled a meeting with you$forWhen. Use this link to join:",
                    onOpenLink = code?.let { c -> { onJoinScheduledMeeting?.invoke(c, cardTitle) } },
                )
            }
            "meeting_recording" -> MeetingInfoCard(
                isMine = isMine,
                icon = Icons.Default.VideoLibrary,
                title = card.optString("meeting_title").takeIf { it.isNotBlank() } ?: "Meeting recording",
                body = listOfNotNull(
                    "Recording",
                    card.optInt("duration_seconds", 0).takeIf { it > 0 }?.let { formatDuration(it) },
                ).joinToString(" · "),
            )
            "meeting_notes" -> MeetingInfoCard(
                isMine = isMine,
                icon = Icons.Default.Description,
                title = card.optString("meeting_title").takeIf { it.isNotBlank() } ?: "Meeting notes",
                body = card.optString("summary").takeIf { it.isNotBlank() } ?: "Notes are ready",
            )
            else -> MeetingInfoCard(
                isMine = isMine,
                icon = Icons.Default.Event,
                title = "Meeting update",
                body = "",
            )
        }
        return
    }
    var showMenu by remember { mutableStateOf(false) }
    var showInfo by remember { mutableStateOf(false) }
    val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current

    if (showInfo) {
        AlertDialog(
            onDismissRequest = { showInfo = false },
            confirmButton = { TextButton(onClick = { showInfo = false }) { Text("Close") } },
            title = { Text("Message info") },
            text = {
                Column {
                    Text("Sent: ${formatTimestamp(message.timestamp ?: "")}")
                    Text("Delivered: ${if (message.delivered) "Yes" else "No"}")
                    Text("Read: ${if (message.read) "Yes" else "No"}")
                    if (message.isEdited) Text("Edited")
                }
            },
        )
    }

    if (message.isDeleted) {
        Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = if (isMine) Alignment.End else Alignment.Start) {
            Box(
                modifier = Modifier
                    .widthIn(max = 260.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color.Transparent)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Text("This message was deleted", color = TextSecondary, fontStyle = androidx.compose.ui.text.font.FontStyle.Italic, style = MaterialTheme.typography.bodySmall)
            }
        }
        return
    }

    val isPrivateTagged = message.contentType == "private_tagged"
    // Older/other backends don't always tag content_type="encrypted"; treat the
    // presence of an encrypted key or an unreadable payload as locked too.
    val isEncrypted = message.contentType == "encrypted" ||
            message.encryptedKey != null ||
            message.iv != null
    val privatePurple = Color(0xFFA78BFA)
    val showDecoy = decryptedText == null && (isEncrypted || looksLikeCiphertext(message.content))

    val bubbleColor = when {
        isPrivateTagged -> Color(0xFF1A1020)
        isMine -> ChatBubbleSelf
        else -> ChatBubbleOther
    }
    val bubbleShape = if (isMine) {
        RoundedCornerShape(topStart = 18.dp, topEnd = 4.dp, bottomStart = 18.dp, bottomEnd = 18.dp)
    } else {
        RoundedCornerShape(topStart = 4.dp, topEnd = 18.dp, bottomStart = 18.dp, bottomEnd = 18.dp)
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = if (isMine) Alignment.End else Alignment.Start,
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
            verticalAlignment = Alignment.Bottom,
        ) {
            // Sender avatar for group received messages
            if (isGroup && !isMine) {
                PersonAvatar(username = senderName ?: "?", person = senderPerson, authToken = authToken, size = 32.dp)
                Spacer(Modifier.width(6.dp))
            } else if (isGroup && isMine) {
                // spacer to align mine bubbles
            }
            Column(horizontalAlignment = if (isMine) Alignment.End else Alignment.Start) {
                // Sender name for group received messages
                if (isGroup && !isMine && senderName != null) {
                    Text(
                        firstNameOf(senderPerson, senderName),
                        style = MaterialTheme.typography.labelSmall,
                        color = avatarColorFor(senderName),
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(start = 4.dp, bottom = 2.dp),
                    )
                }
                if (message.forwardedFromMessageId != null) {
                    Text(
                        "Forwarded", style = MaterialTheme.typography.labelSmall,
                        color = TextSecondary, fontStyle = androidx.compose.ui.text.font.FontStyle.Italic,
                        modifier = Modifier.padding(bottom = 2.dp),
                    )
                }
                if (replyToMsg != null) {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 220.dp)
                            .padding(bottom = 3.dp)
                            .background(Color.Transparent),
                    ) {
                        Text(replyToMsg.sender ?: "", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = DilarionRed)
                        Text(
                            if (replyToMsg.isDeleted) "Message deleted" else (replyToMsg.decoyContent ?: "…"),
                            style = MaterialTheme.typography.labelSmall, color = TextSecondary, maxLines = 1,
                        )
                    }
                }
                Box {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 260.dp)
                            .clip(bubbleShape)
                            .background(bubbleColor)
                            .combinedClickable(
                                onClick = { if (!isPrivateTagged && isEncrypted && decryptedText == null) onTapLocked() },
                                onLongClick = { showMenu = true },
                            )
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                    if (isPrivateTagged) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(
                                "Private message for @${message.recipient}",
                                color = privatePurple,
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    } else if (showDecoy) {
                        Text(
                            decoyTextFor(message),
                            color = TextPrimary.copy(alpha = 0.65f),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    } else if (message.contentType == "gif" && decryptedText != null) {
                        AsyncImage(
                            model = ImageRequest.Builder(LocalContext.current).data(decryptedText).crossfade(true).build(),
                            contentDescription = "GIF",
                            modifier = Modifier.widthIn(max = 220.dp).heightIn(max = 220.dp).clip(RoundedCornerShape(10.dp)),
                        )
                    } else if (message.contentType == "sticker" && decryptedText != null) {
                        val sticker = com.dilarion.app.ui.components.stickerById(decryptedText.removePrefix("sticker:"))
                        Text(sticker?.glyph ?: "[sticker]", fontSize = 56.sp)
                    } else {
                        com.dilarion.app.ui.components.LinkifiedText(
                            text = decryptedText ?: message.content ?: "",
                            color = TextPrimary,
                            style = MaterialTheme.typography.bodyMedium,
                            linkColor = if (isMine) Color(0xFF1D4ED8) else MaterialTheme.colorScheme.primary,
                            onTapText = { if (!isPrivateTagged && isEncrypted && decryptedText == null) onTapLocked() },
                            onLongPress = { showMenu = true },
                        )
                    }
                    Spacer(Modifier.height(2.dp))
                    Row(
                        modifier = Modifier.align(Alignment.End),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        if (message.isPinned) Text("📌", fontSize = 10.sp)
                        if (isStarred) Text("★", fontSize = 10.sp, color = Color(0xFFF59E0B))
                        if (message.isEdited) {
                            Text("edited", style = MaterialTheme.typography.labelSmall, color = TextSecondary, fontStyle = androidx.compose.ui.text.font.FontStyle.Italic)
                        }
                        Text(
                            formatTimestamp(message.timestamp ?: ""),
                            style = MaterialTheme.typography.labelSmall,
                            color = TextSecondary,
                        )
                        if (isMine) {
                            when {
                                message.id < 0 -> Icon(
                                    Icons.Default.AccessTime, null,
                                    modifier = Modifier.size(11.dp), tint = TextSecondary.copy(alpha = 0.6f),
                                )
                                message.read -> Icon(
                                    Icons.Default.DoneAll, null,
                                    modifier = Modifier.size(14.dp), tint = Color(0xFFEF4444),
                                )
                                else -> Icon(
                                    Icons.Default.Done, null,
                                    modifier = Modifier.size(14.dp), tint = TextSecondary,
                                )
                            }
                        }
                    }
                    }
                    if (showMenu) {
                        MessageActionsPopup(
                            isMine = isMine,
                            isPinned = message.isPinned,
                            isStarred = isStarred,
                            onDismiss = { showMenu = false },
                            onReact = onReact,
                            onReply = onReply,
                            onForward = onForward,
                            onCopy = {
                                val text = decryptedText ?: message.content?.takeIf { !isEncrypted && !looksLikeCiphertext(it) }
                                if (text != null) clipboard.setText(androidx.compose.ui.text.AnnotatedString(text))
                            },
                            onInfo = { showInfo = true },
                            onPinToggle = onPinToggle,
                            onStarToggle = onStar,
                            onEdit = if (isMine) onEdit else null,
                            onDelete = onDelete,
                            onTranslate = onTranslate?.let { cb ->
                                val text = decryptedText ?: message.content?.takeIf { !isEncrypted && !looksLikeCiphertext(it) }
                                if (text != null) ({ cb(text) }) else null
                            },
                        )
                    }
                }
                ChatReactionPills(message.reactions, onReact)
            }
        }
    }
}

// Server timestamps are UTC (ISO-8601 with a +00:00 offset). Parse the offset
// and convert to the device's own zone so messages show the viewer's real local
// time (WAT for users in West Africa) — never the raw UTC wall-clock.
private fun isoToLocal(iso: String): java.time.ZonedDateTime? = runCatching {
    java.time.OffsetDateTime.parse(iso).atZoneSameInstant(java.time.ZoneId.systemDefault())
}.getOrElse {
    runCatching {
        java.time.LocalDateTime.parse(iso).atZone(java.time.ZoneOffset.UTC)
            .withZoneSameInstant(java.time.ZoneId.systemDefault())
    }.getOrNull()
}

private fun formatTimestamp(iso: String): String =
    isoToLocal(iso)?.format(java.time.format.DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault())) ?: ""

private fun isSameDay(iso1: String, iso2: String): Boolean {
    val a = isoToLocal(iso1)?.toLocalDate() ?: return iso1.take(10) == iso2.take(10)
    val b = isoToLocal(iso2)?.toLocalDate() ?: return iso1.take(10) == iso2.take(10)
    return a == b
}

private fun formatDateLabel(iso: String): String = runCatching {
    val zoned = isoToLocal(iso) ?: return@runCatching ""
    val date = zoned.toLocalDate()
    val today = java.time.LocalDate.now()
    when (date) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> zoned.format(java.time.format.DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.getDefault()))
    }
}.getOrElse { "" }

@Composable
private fun DateSeparator(timestamp: String) {
    val label = remember(timestamp) { formatDateLabel(timestamp) }
    if (label.isEmpty()) return
    Box(
        modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = TextSecondary,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.5.sp,
            modifier = Modifier
                .background(BorderGrey.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
                .padding(horizontal = 14.dp, vertical = 5.dp),
        )
    }
}

@Composable
private fun ContactInfoDialog(
    username: String,
    mediaCount: Int,
    starredCount: Int,
    isMuted: Boolean,
    isArchived: Boolean,
    isLocked: Boolean,
    onCall: () -> Unit,
    onToggleMute: () -> Unit,
    onToggleArchive: () -> Unit,
    onToggleLock: () -> Unit,
    onDelete: () -> Unit,
    onDismiss: () -> Unit,
) {
    var confirmDelete by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                Box(
                    modifier = Modifier.size(64.dp).clip(CircleShape).background(DilarionRed),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(usernameInitials(username), color = SurfaceWhite, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                }
                Spacer(Modifier.height(8.dp))
                Text(username, style = MaterialTheme.typography.titleMedium)
            }
        },
        text = {
            Column {
                Button(onClick = onCall, modifier = Modifier.fillMaxWidth(), colors = ButtonDefaults.buttonColors(containerColor = DilarionRed)) {
                    Icon(Icons.Default.Call, null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Call")
                }
                Spacer(Modifier.height(16.dp))
                ContactInfoRow(Icons.Default.Photo, "Media, links and docs", mediaCount.toString())
                ContactInfoRow(Icons.Default.Star, "Starred", if (starredCount > 0) starredCount.toString() else "None")
                Spacer(Modifier.height(8.dp))
                ContactInfoActionRow(if (isMuted) "Unmute notifications" else "Mute notifications", onToggleMute)
                ContactInfoActionRow(if (isArchived) "Unarchive chat" else "Archive chat", onToggleArchive)
                ContactInfoActionRow(if (isLocked) "Unlock chat" else "Lock chat", onToggleLock)
                if (confirmDelete) {
                    ContactInfoActionRow("Confirm delete chat", onDelete, danger = true)
                } else {
                    ContactInfoActionRow("Delete chat", { confirmDelete = true }, danger = true)
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

@Composable
private fun ContactInfoRow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, value: String) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Icon(icon, null, tint = TextSecondary, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(12.dp))
        Text(label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Text(value, color = TextSecondary, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun ContactInfoActionRow(label: String, onClick: () -> Unit, danger: Boolean = false) {
    Text(
        label,
        color = if (danger) DilarionRed else MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 10.dp),
    )
}

@Composable
private fun MembersSheetDialog(
    members: List<com.dilarion.app.data.model.GroupMember>,
    currentUsername: String,
    busy: Boolean,
    error: String?,
    onPromote: (String) -> Unit,
    onDemote: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val amIAdmin = members.find { it.username == currentUsername }?.role == "admin"
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Group members") },
        text = {
            Column {
                error?.let { Text(it, color = DilarionRed, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(bottom = 8.dp)) }
                members.forEach { member ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                    ) {
                        Box(
                            modifier = Modifier.size(32.dp).clip(CircleShape).background(avatarColorFor(member.username)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(usernameInitials(member.username), color = SurfaceWhite, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(member.username, style = MaterialTheme.typography.bodyMedium)
                            if (member.role == "admin") {
                                Text("Admin", style = MaterialTheme.typography.labelSmall, color = DilarionRed)
                            }
                        }
                        if (amIAdmin && member.username != currentUsername) {
                            TextButton(
                                onClick = { if (member.role == "admin") onDemote(member.username) else onPromote(member.username) },
                                enabled = !busy,
                            ) {
                                Text(if (member.role == "admin") "Demote" else "Promote", fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

/** content_type values whose content is a JSON card payload, not chat text. */
private val SYSTEM_CARD_TYPES = setOf("meeting", "meeting_recording", "meeting_notes")

/** Server timestamps may come with or without an offset; bare ones are UTC. */
private fun parseMeetingStart(iso: String): java.time.ZonedDateTime? = runCatching {
    java.time.OffsetDateTime.parse(iso).atZoneSameInstant(java.time.ZoneId.systemDefault())
}.recoverCatching {
    java.time.LocalDateTime.parse(iso).atZone(java.time.ZoneOffset.UTC).withZoneSameInstant(java.time.ZoneId.systemDefault())
}.getOrNull()

/** "Dec 3 at 2:30 PM" for the invite line on a scheduled-meeting card. */
private fun meetingStartText(scheduledAt: String): String {
    val start = parseMeetingStart(scheduledAt) ?: return ""
    return start.format(java.time.format.DateTimeFormatter.ofPattern("MMM d 'at' h:mm a"))
}

private fun meetingRange(scheduledAt: String, durationMinutes: Int): String = runCatching {
    val start = parseMeetingStart(scheduledAt)!!
    val day = java.time.format.DateTimeFormatter.ofPattern("MMM d")
    val time = java.time.format.DateTimeFormatter.ofPattern("h:mm a")
    val end = start.plusMinutes(durationMinutes.toLong())
    if (durationMinutes > 0) "${start.format(day)} · ${start.format(time)} – ${end.format(time)}"
    else "${start.format(day)} · ${start.format(time)}"
}.getOrDefault("")

private fun formatDuration(seconds: Int): String {
    val h = seconds / 3600
    val m = (seconds % 3600) / 60
    val s = seconds % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

@Composable
private fun MeetingInviteCard(
    isMine: Boolean,
    title: String,
    subtitle: String,
    onJoin: (() -> Unit)?,
    link: String? = null,
    linkIntro: String? = null,
    onOpenLink: (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
    ) {
      Column(
          modifier = Modifier
              .widthIn(min = 220.dp, max = 280.dp)
              .clip(RoundedCornerShape(14.dp))
              .background(if (isMine) ChatBubbleSelf else ChatBubbleOther)
              .padding(10.dp),
      ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.primary),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Default.Videocam, null, tint = Color.White, modifier = Modifier.size(20.dp))
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = TextPrimary, maxLines = 2)
                if (subtitle.isNotBlank()) Text(subtitle, fontSize = 12.sp, color = TextSecondary)
            }
            if (onJoin != null) {
                Button(
                    onClick = onJoin,
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
                ) { Text("Join", fontSize = 13.sp) }
            }
        }
        if (link != null) {
            val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
            var copied by remember { mutableStateOf(false) }
            LaunchedEffect(copied) {
                if (copied) { kotlinx.coroutines.delay(1800); copied = false }
            }
            Spacer(Modifier.height(8.dp))
            if (!linkIntro.isNullOrBlank()) {
                Text(linkIntro, fontSize = 12.sp, color = TextSecondary, lineHeight = 16.sp)
                Spacer(Modifier.height(4.dp))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    link,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.primary,
                    textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline,
                    modifier = Modifier.weight(1f).clickable(enabled = onOpenLink != null) { onOpenLink?.invoke() },
                )
                Spacer(Modifier.width(8.dp))
                OutlinedButton(
                    onClick = {
                        clipboard.setText(androidx.compose.ui.text.AnnotatedString(link))
                        copied = true
                    },
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                    modifier = Modifier.height(30.dp),
                ) { Text(if (copied) "Copied" else "Copy", fontSize = 12.sp) }
            }
        }
      }
    }
}

@Composable
private fun MeetingInfoCard(
    isMine: Boolean,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    body: String,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .widthIn(min = 200.dp, max = 280.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(if (isMine) ChatBubbleSelf else ChatBubbleOther)
                .padding(10.dp),
        ) {
            Box(
                Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(MaterialTheme.colorScheme.primary),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, null, tint = Color.White, modifier = Modifier.size(20.dp))
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = TextPrimary, maxLines = 2)
                if (body.isNotBlank()) Text(body, fontSize = 12.sp, color = TextSecondary, maxLines = 4)
            }
        }
    }
}

@Composable
private fun GroupCallCard(isMine: Boolean, isVideo: Boolean, startedBy: String, onJoin: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .widthIn(min = 220.dp, max = 280.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(if (isMine) ChatBubbleSelf else ChatBubbleOther)
                .padding(10.dp),
        ) {
            Box(
                Modifier.size(38.dp).clip(CircleShape).background(Color(0xFF25D366)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(if (isVideo) Icons.Default.Videocam else Icons.Default.Call, null, tint = Color.White, modifier = Modifier.size(20.dp))
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(if (isVideo) "Group video call" else "Group voice call", fontWeight = FontWeight.Bold, fontSize = 14.sp, color = TextPrimary)
                Text("Started by $startedBy", fontSize = 12.sp, color = TextSecondary)
            }
            Button(
                onClick = onJoin,
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF25D366)),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
            ) { Text("Join", fontSize = 13.sp) }
        }
    }
}
