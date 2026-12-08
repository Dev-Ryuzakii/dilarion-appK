package com.dilarion.app.ui.screens.chat

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.media.PlaybackParams
import android.net.Uri
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dilarion.app.data.api.ApiService
import com.dilarion.app.data.model.CopilotComposeRequest
import com.dilarion.app.data.model.CopilotDocumentQARequest
import com.dilarion.app.data.model.CopilotSummarizeRequest
import com.dilarion.app.data.model.CopilotTranslateRequest
import com.dilarion.app.data.model.GroupMember
import com.dilarion.app.data.model.MediaItem
import com.dilarion.app.data.model.Message
import com.dilarion.app.data.model.MessageEditRequest
import com.dilarion.app.data.model.ReactionRequest
import com.dilarion.app.data.model.SendDmRequest
import com.dilarion.app.data.model.SendGroupMessageRequest
import com.dilarion.app.security.SessionManager
import com.dilarion.app.services.PresenceService
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.nio.ByteOrder
import javax.inject.Inject
import kotlin.math.sqrt
import com.dilarion.app.utils.toUserMessage

data class VoiceWaveform(val bars: List<Float>, val durationMs: Int)

data class CopilotResultUi(val title: String, val loading: Boolean, val error: String?, val content: String?)

enum class PendingUploadKind { IMAGE, DOCUMENT, VOICE }

// The backend replaces these with organization-aware Ollama output. Keep the
// client fallback strictly work-only for optimistic UI and older servers.
private val WORK_DECOY_PHRASES = listOf(
    "I will share the project update before the review",
    "Can you confirm the deadline for this task",
    "The client feedback is ready for review",
    "I am checking the numbers before sending the report",
    "The ticket is assigned and the fix is in progress",
    "Please review the draft and add your notes",
    "I will send the updated file after the meeting",
    "The approval is still pending with operations",
    "Can we review the project timeline on the next call",
    "The deployment is complete and the system looks stable",
)

private fun workDecoy(): String = WORK_DECOY_PHRASES.random()

// WhatsApp-style optimistic bubble — shown the instant a send starts, in the
// spot the real bubble will land, removed once loadMedia() picks up the real
// MediaItem (or on failure). Never persisted, purely a local placeholder.
data class PendingUpload(
    val id: String = java.util.UUID.randomUUID().toString(),
    val kind: PendingUploadKind,
    val filename: String,
    val previewUri: Uri? = null,
    val timestamp: String = java.time.Instant.now().toString(),
)

sealed class ChatItem {
    abstract val timestamp: String?

    data class TextMessage(val message: Message) : ChatItem() {
        override val timestamp: String? = message.timestamp
    }

    data class MediaMessage(val item: MediaItem) : ChatItem() {
        override val timestamp: String? = item.timestamp
    }

    data class Pending(val upload: PendingUpload) : ChatItem() {
        override val timestamp: String? = upload.timestamp
    }
}

data class ChatUiState(
    val messages: List<Message> = emptyList(),
    val mediaItems: List<MediaItem> = emptyList(),
    val localFilePaths: Map<String, String> = emptyMap(),
    val isLoading: Boolean = true,
    val isSending: Boolean = false,
    val isUploadingMedia: Boolean = false,
    val pendingUploads: List<PendingUpload> = emptyList(),
    val currentUsername: String = "",
    /** The person on the other side of this 1:1 chat is typing right now. */
    val peerTyping: Boolean = false,
    val error: String? = null,
    // Per-item unlock — "msg_<id>" / "media_<mediaId>". Entering the master token
    // reveals only the ONE item that prompted for it, not the whole conversation
    // (matches desktop: masterToken is never retained, each locked bubble prompts
    // and discards it after use).
    val unlockedIds: Set<String> = emptySet(),
    val decryptedTexts: Map<Int, String> = emptyMap(),
    // Non-null while the in-app document viewer is showing; keys documentBytesCache.
    val viewingDocumentKey: String? = null,
    val savedMasterToken: String? = null,
    val isRecording: Boolean = false,
    val recordingSeconds: Int = 0,
    val playingMediaId: String? = null,
    // WhatsApp-style voice bubble — real per-recording waveform (not
    // decorative) plus its duration, known up front from the file itself
    // rather than only once playback starts. Keyed by the same cacheKey as
    // localFilePaths ("real_<id>"/"fake_<id>") so decoy vs real never share
    // a waveform. playbackPositionMs only applies to whichever mediaId is
    // currently playing (one MediaPlayer at a time).
    val waveforms: Map<String, VoiceWaveform> = emptyMap(),
    val playbackPositionMs: Int = 0,
    val playbackSpeed: Float = 1f,
    val groupMembers: List<GroupMember> = emptyList(),
    /** Everyone in the organization by username: names, photos, bio, job title. */
    val people: Map<String, com.dilarion.app.data.model.UserInfo> = emptyMap(),
    /** Bearer for loading profile photos (the endpoint needs auth). */
    val authToken: String? = null,
    val taggedUser: String? = null,
    val mentionQuery: String? = null,
    val replyTarget: Message? = null,
    val editingMessage: Message? = null,
    val forwardTarget: Message? = null,
    val forwardError: String? = null,
    val starredIds: Set<Int> = emptySet(),
    val copilotResult: CopilotResultUi? = null,
    val replySuggestions: List<String>? = null,
    val suggestLoading: Boolean = false,
    val showMembersSheet: Boolean = false,
    /** The open group was deleted or this user was removed from it. */
    val groupGone: Boolean = false,
    val groupAdminBusy: Boolean = false,
    val groupAdminError: String? = null,
    // Chat settings (archive/mute/lock/delete-for-me) for THIS thread specifically.
    val chatSettings: com.dilarion.app.data.model.ChatSettingsItem? = null,
    val showChatMenu: Boolean = false,
    val showContactInfo: Boolean = false,
    val showMediaPicker: Boolean = false,
    val gifs: List<com.dilarion.app.data.model.GifResult> = emptyList(),
    val gifsLoading: Boolean = false,
    val gifsError: String? = null,
)

@HiltViewModel
class ChatViewModel @Inject constructor(
    private val apiService: ApiService,
    private val sessionManager: SessionManager,
    private val presenceService: PresenceService,
    private val cryptoManager: com.dilarion.app.security.CryptoManager,
) : ViewModel() {

    private val _uiState = MutableStateFlow(ChatUiState())
    val uiState: StateFlow<ChatUiState> = _uiState

    private var peerUsername: String = ""
    private var groupId: Int? = null

    private var mediaRecorder: MediaRecorder? = null
    private var recordingFile: File? = null
    private var timerJob: Job? = null
    private var mediaPlayer: MediaPlayer? = null
    private var positionJob: Job? = null

    fun init(username: String, gId: Int?) {
        peerUsername = username
        groupId = gId
        viewModelScope.launch {
            val me = sessionManager.username.first() ?: ""
            val masterToken = sessionManager.masterToken.first()
            _uiState.value = _uiState.value.copy(currentUsername = me, savedMasterToken = masterToken)
            loadMessages()
            loadStarred()
            if (gId == null) loadMedia()
            else loadGroupMembers(gId)
            loadChatSettings()
            loadPeople()
            observeWebSocket()
        }
    }

    private fun loadPeople() {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            _uiState.value = _uiState.value.copy(authToken = token)
            runCatching { apiService.getUsers("Bearer $token").body() }.getOrNull()?.let { users ->
                _uiState.value = _uiState.value.copy(
                    people = users.mapNotNull { u -> u.username?.let { it to u } }.toMap(),
                )
            }
        }
    }

    private fun loadGroupMembers(gId: Int) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                val members = apiService.getGroupMembers("Bearer $token", gId).body() ?: emptyList()
                _uiState.value = _uiState.value.copy(groupMembers = members)
            }
        }
    }

    fun toggleMembersSheet(show: Boolean) {
        _uiState.value = _uiState.value.copy(showMembersSheet = show, groupAdminError = null)
    }

    fun promoteMember(username: String) {
        val gId = groupId ?: return
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            _uiState.value = _uiState.value.copy(groupAdminBusy = true, groupAdminError = null)
            runCatching { apiService.promoteGroupMember("Bearer $token", gId, username) }
                .onSuccess { response ->
                    if (response.isSuccessful) loadGroupMembers(gId)
                    else _uiState.value = _uiState.value.copy(groupAdminError = "Failed to promote $username")
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(groupAdminError = e.toUserMessage("Couldn't update the group. Please try again.")) }
            _uiState.value = _uiState.value.copy(groupAdminBusy = false)
        }
    }

    fun demoteMember(username: String) {
        val gId = groupId ?: return
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            _uiState.value = _uiState.value.copy(groupAdminBusy = true, groupAdminError = null)
            runCatching { apiService.demoteGroupMember("Bearer $token", gId, username) }
                .onSuccess { response ->
                    if (response.isSuccessful) loadGroupMembers(gId)
                    else _uiState.value = _uiState.value.copy(groupAdminError = "Failed to demote $username — a group needs at least one admin")
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(groupAdminError = e.toUserMessage("Couldn't update the group. Please try again.")) }
            _uiState.value = _uiState.value.copy(groupAdminBusy = false)
        }
    }

    // ── Chat settings: archive / mute / lock / delete-for-me ────────────────────
    // Purely local to this user — never visible to or affecting the other party.

    fun toggleChatMenu(show: Boolean) {
        _uiState.value = _uiState.value.copy(showChatMenu = show)
    }

    fun toggleContactInfo(show: Boolean) {
        _uiState.value = _uiState.value.copy(showContactInfo = show)
    }

    fun toggleMediaPicker(show: Boolean) {
        _uiState.value = _uiState.value.copy(showMediaPicker = show)
        if (show && _uiState.value.gifs.isEmpty()) searchGifs("")
    }

    fun searchGifs(query: String) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            _uiState.value = _uiState.value.copy(gifsLoading = true, gifsError = null)
            runCatching {
                val resp = if (query.isBlank()) apiService.getTrendingGifs("Bearer $token")
                else apiService.searchGifs("Bearer $token", query)
                if (resp.isSuccessful) resp.body()?.results ?: emptyList() else throw Exception("Couldn't load GIFs right now. Please try again.")
            }.onSuccess { results ->
                _uiState.value = _uiState.value.copy(gifsLoading = false, gifs = results)
            }.onFailure { e ->
                _uiState.value = _uiState.value.copy(gifsLoading = false, gifsError = e.toUserMessage("Couldn't load GIFs right now. Please try again."))
            }
        }
    }

    private fun loadChatSettings() {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching { apiService.getChatSettings("Bearer $token").body() }
                .getOrNull()?.settings?.let { all ->
                    val mine = if (groupId != null) all.find { it.groupId == groupId }
                    else all.find { it.peerUsername == peerUsername }
                    _uiState.value = _uiState.value.copy(chatSettings = mine)
                }
        }
    }

    private fun updateChatSettings(isArchived: Boolean? = null, isMuted: Boolean? = null, isLocked: Boolean? = null) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val req = com.dilarion.app.data.model.ChatSettingsUpdateRequest(
                peerUsername = if (groupId == null) peerUsername else null,
                groupId = groupId,
                isArchived = isArchived,
                isMuted = isMuted,
                isLocked = isLocked,
            )
            runCatching { apiService.updateChatSettings("Bearer $token", req) }
                .onSuccess { response -> response.body()?.let { _uiState.value = _uiState.value.copy(chatSettings = it) } }
        }
    }

    fun toggleArchive() = updateChatSettings(isArchived = !(_uiState.value.chatSettings?.isArchived ?: false))
    fun toggleMute() = updateChatSettings(isMuted = !(_uiState.value.chatSettings?.isMuted ?: false))
    fun toggleLock() = updateChatSettings(isLocked = !(_uiState.value.chatSettings?.isLocked ?: false))

    fun deleteChatForMe(onDone: () -> Unit) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val req = com.dilarion.app.data.model.ChatDeleteRequestBody(
                peerUsername = if (groupId == null) peerUsername else null,
                groupId = groupId,
            )
            runCatching { apiService.deleteChatForMe("Bearer $token", req) }
                .onSuccess { onDone() }
        }
    }

    fun setTaggedUser(username: String?) {
        _uiState.value = _uiState.value.copy(taggedUser = username, mentionQuery = null)
    }

    fun setMentionQuery(query: String?) {
        _uiState.value = _uiState.value.copy(mentionQuery = query)
    }

    /**
     * Reveals exactly one item — [targetKey] is "msg_<id>" for a text message or
     * "media_<mediaId>" for a document/image/voice note. Never unlocks anything
     * else; the caller must ask again for the next locked item.
     */
    fun unlock(enteredToken: String, targetKey: String): Boolean {
        val saved = _uiState.value.savedMasterToken
        if (saved == null || enteredToken != saved) return false
        _uiState.value = _uiState.value.copy(unlockedIds = _uiState.value.unlockedIds + targetKey)
        if (targetKey.startsWith("msg_")) {
            decryptOne(targetKey.removePrefix("msg_").toIntOrNull())
        }
        // Auto-relock after 30s, like desktop's EncryptedBubble/MediaBubble —
        // reopening this exact item within that window needs no re-entry,
        // past it the master token is required again, not silently reused.
        viewModelScope.launch {
            kotlinx.coroutines.delay(30_000)
            _uiState.value = _uiState.value.copy(unlockedIds = _uiState.value.unlockedIds - targetKey)
            if (targetKey.startsWith("msg_")) {
                targetKey.removePrefix("msg_").toIntOrNull()?.let { id ->
                    _uiState.value = _uiState.value.copy(decryptedTexts = _uiState.value.decryptedTexts - id)
                }
            }
        }
        return true
    }

    private fun decryptOne(messageId: Int?) {
        val id = messageId ?: return
        val msg = _uiState.value.messages.find { it.id == id } ?: return
        if (msg.content == null || msg.encryptedKey == null || msg.iv == null) return
        viewModelScope.launch {
            val privKey = sessionManager.privateKey.first()
            val myDeviceUuid = sessionManager.deviceUuid.first()
            val me = _uiState.value.currentUsername
            if (privKey.isNullOrBlank()) return@launch
            val plain = try {
                cryptoManager.decryptForMe(msg.content, msg.encryptedKey, msg.iv, privKey, listOf(myDeviceUuid, me))
            } catch (e: Exception) {
                "[Decryption Failed]"
            }
            _uiState.value = _uiState.value.copy(decryptedTexts = _uiState.value.decryptedTexts + (id to plain))
        }
    }

    /** Same decrypt path as decryptOne, but returns the plaintext instead of
     * only stashing it in state — used by edit/forward which need the text
     * itself, not just a UI reveal. */
    private suspend fun decryptMessageText(msg: Message): String? {
        if (msg.content == null || msg.encryptedKey == null || msg.iv == null) return null
        val privKey = sessionManager.privateKey.first()
        val myDeviceUuid = sessionManager.deviceUuid.first()
        val me = _uiState.value.currentUsername
        if (privKey.isNullOrBlank()) return null
        return try {
            cryptoManager.decryptForMe(msg.content, msg.encryptedKey, msg.iv, privKey, listOf(myDeviceUuid, me))
        } catch (e: Exception) {
            null
        }
    }

    // ── Collaboration actions ────────────────────────────────────────────────────

    fun toggleReaction(messageId: Int, emoji: String) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching { apiService.toggleReaction("Bearer $token", messageId, ReactionRequest(emoji)) }
            loadMessages()
        }
    }

    fun togglePin(msg: Message) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                if (msg.isPinned) apiService.unpinMessage("Bearer $token", msg.id)
                else apiService.pinMessage("Bearer $token", msg.id)
            }
            loadMessages()
        }
    }

    fun toggleStar(msg: Message) {
        val isStarred = _uiState.value.starredIds.contains(msg.id)
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                if (isStarred) apiService.unstarMessage("Bearer $token", msg.id)
                else apiService.starMessage("Bearer $token", msg.id)
            }.onSuccess {
                val ids = _uiState.value.starredIds
                _uiState.value = _uiState.value.copy(
                    starredIds = if (isStarred) ids - msg.id else ids + msg.id
                )
            }
        }
    }

    private fun loadStarred() {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                apiService.getStarredMessages("Bearer $token").body()?.messages ?: emptyList()
            }.onSuccess { starred ->
                _uiState.value = _uiState.value.copy(starredIds = starred.map { it.id }.toSet())
            }
        }
    }

    /** WhatsApp-style: "everyone" tombstones it for the whole chat (sender, or a
     *  group admin in a group); "me" just hides it for this user. */
    fun deleteMessage(msg: Message, scope: String = "everyone") {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val resp = runCatching { apiService.deleteMessage("Bearer $token", msg.id, scope) }.getOrNull()
            if (resp == null || !resp.isSuccessful) {
                _uiState.value = _uiState.value.copy(error = "Couldn't delete message")
                return@launch
            }
            _uiState.value = _uiState.value.copy(
                messages = if (scope == "me") _uiState.value.messages.filterNot { it.id == msg.id }
                else _uiState.value.messages.map { if (it.id == msg.id) it.copy(isDeleted = true) else it },
            )
            loadMessages()
        }
    }

    /** True when the viewer is an admin of the open group. */
    fun isGroupAdmin(): Boolean {
        val me = _uiState.value.currentUsername
        return groupId != null && _uiState.value.groupMembers.any { it.username == me && it.role == "admin" }
    }

    fun setReplyTarget(msg: Message?) {
        _uiState.value = _uiState.value.copy(replyTarget = msg, editingMessage = null)
    }

    fun setForwardTarget(msg: Message?) {
        _uiState.value = _uiState.value.copy(forwardTarget = msg, forwardError = null)
    }

    /** Edit requires the plaintext to prefill the composer — uses the device's
     * own private key directly (same as any decrypt), no master-token gate
     * needed since it's not a UI reveal, just recovering text to re-send. */
    fun startEdit(msg: Message, onReady: (String) -> Unit, onFail: (String) -> Unit) {
        viewModelScope.launch {
            val plain = decryptMessageText(msg)
            if (plain == null) {
                onFail("Could not decrypt this message to edit it")
            } else {
                _uiState.value = _uiState.value.copy(editingMessage = msg, replyTarget = null)
                onReady(plain)
            }
        }
    }

    fun cancelComposerAction() {
        _uiState.value = _uiState.value.copy(replyTarget = null, editingMessage = null)
    }

    fun forwardMessage(targetUsername: String) {
        val target = _uiState.value.forwardTarget ?: return
        if (targetUsername.isBlank()) return
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val bearer = "Bearer $token"
            val me = _uiState.value.currentUsername
            _uiState.value = _uiState.value.copy(forwardError = null)
            val plain = decryptMessageText(target)
            if (plain == null) {
                _uiState.value = _uiState.value.copy(forwardError = "Unlock this message first")
                return@launch
            }
            runCatching {
                val deviceKeys = mutableMapOf<String, String>()
                for (u in setOf(targetUsername, me)) {
                    apiService.getUserDevices(bearer, u).body()?.devices?.forEach { d ->
                        if (d.publicKey.isNotBlank()) deviceKeys[d.deviceUuid] = d.publicKey
                    }
                }
                // Always wrap for this phone's own key too, even if the server's
                // device list has dropped it (revoked, or registration failed), so
                // our own sent messages stay readable here.
                sessionManager.publicKey.first()?.takeIf { it.isNotBlank() && it !in deviceKeys.values }?.let { own ->
                    deviceKeys[sessionManager.deviceUuid.first() ?: "self:$me"] = own
                }
                if (deviceKeys.isEmpty()) throw Exception("$targetUsername has no linked devices with encryption keys yet")
                val (ciphertext, encKeysMap, iv) = cryptoManager.encryptGroupMessage(plain, deviceKeys)
                val encryptedKeyJson = com.google.gson.Gson().toJson(encKeysMap)
                apiService.sendDm(bearer, SendDmRequest(targetUsername, ciphertext, encryptedKeyJson, iv, workDecoy(), forwardedFromMessageId = target.id))
                _uiState.value = _uiState.value.copy(forwardTarget = null)
            }.onFailure {
                _uiState.value = _uiState.value.copy(forwardError = it.toUserMessage(it.message ?: "Couldn't forward that message. Please try again."))
            }
        }
    }

    fun loadMessages() {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val bearer = "Bearer $token"
            val me = _uiState.value.currentUsername
            runCatching {
                val rawMessages: List<Message> = if (groupId != null) {
                    apiService.getGroupMessages(bearer, groupId!!).body()?.messages ?: emptyList()
                } else {
                    apiService.getInbox(bearer).body()?.messages
                        ?.filter { msg ->
                            (msg.sender == peerUsername && msg.recipient == me) ||
                                    (msg.sender == me && msg.recipient == peerUsername)
                        } ?: emptyList()
                }
                // Messages stay in raw/encrypted form here always now — decryptOne()
                // fills in decryptedTexts lazily, per message, only once its own
                // unlock is confirmed. Re-unlock the same message twice in one
                // session and this list refreshing underneath it won't lose that.
                val decrypted = rawMessages

                _uiState.value = _uiState.value.copy(
                    messages = decrypted.sortedBy { it.timestamp },
                    isLoading = false,
                )
            }.onFailure {
                _uiState.value = _uiState.value.copy(isLoading = false, error = it.toUserMessage("Couldn't load messages. Check your connection and try again."))
            }
        }
    }

    private fun loadMedia() {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                val me = _uiState.value.currentUsername
                val items = apiService.getMediaInbox("Bearer $token").body()?.mediaFiles
                    ?.filter { item ->
                        (item.sender == peerUsername && item.recipient == me) ||
                                (item.sender == me && item.recipient == peerUsername)
                    } ?: emptyList()
                _uiState.value = _uiState.value.copy(mediaItems = items)
            }
        }
    }

    fun sendMessage(text: String) {
        if (text.isBlank()) return
        sendTypingStop()
        val tagged = _uiState.value.taggedUser
        val editTarget = _uiState.value.editingMessage
        val replyId = _uiState.value.replyTarget?.id
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val bearer = "Bearer $token"
            val me = _uiState.value.currentUsername
            _uiState.value = _uiState.value.copy(
                isSending = true, taggedUser = null, mentionQuery = null,
                editingMessage = null, replyTarget = null,
            )

            val optimistic = Message(
                id = -System.currentTimeMillis().toInt(),
                sender = me,
                recipient = if (groupId == null) peerUsername else (tagged ?: "group"),
                content = text.trim(),
                groupId = groupId,
                timestamp = java.time.Instant.now().toString(),
            )
            if (editTarget == null) {
                _uiState.value = _uiState.value.copy(
                    messages = (_uiState.value.messages + optimistic).sortedBy { it.timestamp }
                )
            }

            runCatching {
                val decoy = workDecoy()

                // Wrap the AES key once per active device (keyed by device_uuid) of
                // every recipient and of ourselves, so all of everyone's devices read it.
                val recipients: Set<String> = if (groupId != null) {
                    (_uiState.value.groupMembers.map { it.username } + me).toSet()
                } else {
                    setOf(peerUsername, me)
                }
                val deviceKeys = mutableMapOf<String, String>()
                for (u in recipients) {
                    apiService.getUserDevices(bearer, u).body()?.devices?.forEach { d ->
                        if (d.publicKey.isNotBlank()) deviceKeys[d.deviceUuid] = d.publicKey
                    }
                }
                // Always wrap for this phone's own key too, even if the server's
                // device list has dropped it (revoked, or registration failed), so
                // our own sent messages stay readable here.
                sessionManager.publicKey.first()?.takeIf { it.isNotBlank() && it !in deviceKeys.values }?.let { own ->
                    deviceKeys[sessionManager.deviceUuid.first() ?: "self:$me"] = own
                }
                if (deviceKeys.isEmpty()) throw Exception("No linked devices with encryption keys")

                val (ciphertext, encKeysMap, iv) = cryptoManager.encryptGroupMessage(text.trim(), deviceKeys)
                val encryptedKeyJson = com.google.gson.Gson().toJson(encKeysMap)
                if (editTarget != null) {
                    apiService.editMessage(bearer, editTarget.id, MessageEditRequest(ciphertext, encryptedKeyJson, iv, decoy))
                } else if (groupId != null) {
                    // @mentions are detected from typed @username tokens against known
                    // group members — separate from the existing admin-only "tag one
                    // member privately" feature (taggedUser/addressed_to_username).
                    val mentioned = _uiState.value.groupMembers
                        .map { it.username }
                        .filter { Regex("(^|\\s)@$it\\b").containsMatchIn(text.trim()) }
                    apiService.sendGroupMessage(bearer, SendGroupMessageRequest(groupId!!, ciphertext, tagged, encryptedKeyJson, iv, decoy, replyId, mentions = mentioned.ifEmpty { null }))
                } else {
                    apiService.sendDm(bearer, SendDmRequest(peerUsername, ciphertext, encryptedKeyJson, iv, decoy, replyId))
                }
                loadMessages()
            }.onFailure {
                _uiState.value = _uiState.value.copy(
                    messages = if (editTarget == null) _uiState.value.messages.filter { it.id >= 0 } else _uiState.value.messages,
                    error = it.toUserMessage(it.message ?: "Couldn't send your message. Check your connection and try again."),
                    editingMessage = editTarget,
                )
            }
            _uiState.value = _uiState.value.copy(isSending = false)
        }
    }

    /** GIF/sticker share the exact same E2EE + decoy pipeline as text — only
     * the carried string (a GIF URL, or "sticker:<id>") and content_type differ. */
    fun sendSpecial(content: String, contentType: String) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val bearer = "Bearer $token"
            val me = _uiState.value.currentUsername
            _uiState.value = _uiState.value.copy(isSending = true)
            runCatching {
                val decoy = workDecoy()
                val recipients: Set<String> = if (groupId != null) {
                    (_uiState.value.groupMembers.map { it.username } + me).toSet()
                } else {
                    setOf(peerUsername, me)
                }
                val deviceKeys = mutableMapOf<String, String>()
                for (u in recipients) {
                    apiService.getUserDevices(bearer, u).body()?.devices?.forEach { d ->
                        if (d.publicKey.isNotBlank()) deviceKeys[d.deviceUuid] = d.publicKey
                    }
                }
                // Always wrap for this phone's own key too, even if the server's
                // device list has dropped it (revoked, or registration failed), so
                // our own sent messages stay readable here.
                sessionManager.publicKey.first()?.takeIf { it.isNotBlank() && it !in deviceKeys.values }?.let { own ->
                    deviceKeys[sessionManager.deviceUuid.first() ?: "self:$me"] = own
                }
                if (deviceKeys.isEmpty()) throw Exception("No linked devices with encryption keys")

                val (ciphertext, encKeysMap, iv) = cryptoManager.encryptGroupMessage(content, deviceKeys)
                val encryptedKeyJson = com.google.gson.Gson().toJson(encKeysMap)
                if (groupId != null) {
                    apiService.sendGroupMessage(bearer, SendGroupMessageRequest(groupId!!, ciphertext, null, encryptedKeyJson, iv, decoy, contentType = contentType))
                } else {
                    apiService.sendDm(bearer, SendDmRequest(peerUsername, ciphertext, encryptedKeyJson, iv, decoy, contentType = contentType))
                }
                loadMessages()
            }.onFailure {
                _uiState.value = _uiState.value.copy(error = it.toUserMessage(it.message ?: "Couldn't send that. Check your connection and try again."))
            }
            _uiState.value = _uiState.value.copy(isSending = false)
        }
    }

    /** Picked file's real name via the content resolver; ContentResolver's URI segment is not reliable. */
    private fun queryDisplayName(context: Context, uri: Uri): String? {
        return context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    }

    /**
     * Sends any picked file — image, PDF, or other document — classified by its
     * real MIME type. `decoyKind` (invoice/delivery/minutes/memo) picks which
     * decoy document the server generates for this attachment; null lets the
     * server choose one deterministically from the media_id instead.
     */
    fun sendAttachment(uri: Uri, context: Context, decoyKind: String? = null) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val mime = context.contentResolver.getType(uri) ?: "application/octet-stream"
            val displayName = queryDisplayName(context, uri) ?: "attachment"
            val kind = if (mime.startsWith("image/")) PendingUploadKind.IMAGE else PendingUploadKind.DOCUMENT
            val pending = PendingUpload(kind = kind, filename = displayName, previewUri = uri)
            _uiState.value = _uiState.value.copy(
                isUploadingMedia = true,
                pendingUploads = _uiState.value.pendingUploads + pending,
            )
            runCatching {
                val bytes = context.contentResolver.openInputStream(uri)?.readBytes() ?: return@launch
                val tempFile = File(context.cacheDir, "upload_${System.currentTimeMillis()}_$displayName")
                tempFile.writeBytes(bytes)
                val requestFile = tempFile.asRequestBody(mime.toMediaTypeOrNull())
                val filePart = MultipartBody.Part.createFormData("file", displayName, requestFile)
                val resp = uploadAttachment("Bearer $token", filePart, mime, decoyKind)
                tempFile.delete()
                if (!resp.isSuccessful) throw IllegalStateException("Couldn't upload that. Please try again.")
                refreshAfterUpload()
            }.onFailure {
                _uiState.value = _uiState.value.copy(error = it.toUserMessage(it.message ?: "Couldn't send that file. Check your connection and try again."))
            }
            _uiState.value = _uiState.value.copy(
                isUploadingMedia = false,
                pendingUploads = _uiState.value.pendingUploads.filterNot { it.id == pending.id },
            )
        }
    }

    /** Group chats upload to the group (upload_raw_group); 1:1 chats to the peer. */
    private suspend fun uploadAttachment(
        bearer: String,
        filePart: MultipartBody.Part,
        contentType: String,
        decoyKind: String?,
    ): retrofit2.Response<com.dilarion.app.data.model.MediaUploadResponse> {
        val text = "text/plain".toMediaTypeOrNull()
        val contentTypePart = contentType.toRequestBody(text)
        val decoyKindPart = decoyKind?.toRequestBody(text)
        val gId = groupId
        return if (gId != null) {
            apiService.uploadGroupMedia(bearer, gId.toString().toRequestBody(text), filePart, contentTypePart, decoyKindPart)
        } else {
            apiService.uploadMedia(bearer, peerUsername.toRequestBody(text), filePart, contentTypePart, decoyKindPart)
        }
    }

    // Group media arrives as group messages; 1:1 media via the media inbox.
    private fun refreshAfterUpload() {
        if (groupId != null) loadMessages() else loadMedia()
    }

    fun startRecording(context: Context) {
        if (_uiState.value.isRecording) return
        val outFile = File(context.cacheDir, "voice_${System.currentTimeMillis()}.mp4")
        recordingFile = outFile
        @Suppress("DEPRECATION")
        val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            MediaRecorder(context)
        } else {
            MediaRecorder()
        }
        recorder.apply {
            setAudioSource(MediaRecorder.AudioSource.MIC)
            setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            setOutputFile(outFile.absolutePath)
            prepare()
            start()
        }
        mediaRecorder = recorder
        _uiState.value = _uiState.value.copy(isRecording = true, recordingSeconds = 0)
        timerJob = viewModelScope.launch {
            while (true) {
                kotlinx.coroutines.delay(1000)
                _uiState.value = _uiState.value.copy(recordingSeconds = _uiState.value.recordingSeconds + 1)
            }
        }
    }

    fun stopAndSendRecording() {
        val recorder = mediaRecorder ?: return
        val file = recordingFile ?: return
        timerJob?.cancel()
        timerJob = null
        runCatching { recorder.stop() }
        recorder.release()
        mediaRecorder = null
        _uiState.value = _uiState.value.copy(isRecording = false, recordingSeconds = 0)
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            val pending = PendingUpload(kind = PendingUploadKind.VOICE, filename = "Voice message")
            _uiState.value = _uiState.value.copy(
                isUploadingMedia = true,
                pendingUploads = _uiState.value.pendingUploads + pending,
            )
            runCatching {
                val requestFile = file.asRequestBody("audio/mp4".toMediaTypeOrNull())
                val filePart = MultipartBody.Part.createFormData("file", file.name, requestFile)
                val resp = uploadAttachment("Bearer $token", filePart, "media/voice", null)
                file.delete()
                if (!resp.isSuccessful) throw IllegalStateException("Couldn't upload that. Please try again.")
                refreshAfterUpload()
            }.onFailure {
                _uiState.value = _uiState.value.copy(error = it.toUserMessage("Couldn't send that voice message. Check your connection and try again."))
            }
            _uiState.value = _uiState.value.copy(
                isUploadingMedia = false,
                pendingUploads = _uiState.value.pendingUploads.filterNot { it.id == pending.id },
            )
        }
    }

    fun cancelRecording() {
        timerJob?.cancel()
        timerJob = null
        runCatching { mediaRecorder?.stop() }
        mediaRecorder?.release()
        mediaRecorder = null
        recordingFile?.delete()
        recordingFile = null
        _uiState.value = _uiState.value.copy(isRecording = false, recordingSeconds = 0)
    }

    fun playMedia(mediaId: String, useRealAudio: Boolean, context: Context) {
        val cacheKey = "${if (useRealAudio) "real" else "fake"}_$mediaId"
        val existingPath = _uiState.value.localFilePaths[cacheKey]
        if (existingPath != null) {
            ensureWaveform(cacheKey, existingPath)
            startPlayer(existingPath, mediaId)
            return
        }
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            _uiState.value = _uiState.value.copy(playingMediaId = mediaId)
            runCatching {
                val resp = if (useRealAudio) {
                    apiService.downloadMedia("Bearer $token", mediaId)
                } else {
                    apiService.downloadDecoyVoice("Bearer $token", mediaId)
                }
                if (!resp.isSuccessful) {
                    error(if (useRealAudio) "Voice note unavailable (HTTP ${resp.code()})"
                          else "Voice decoy unavailable on the server (HTTP ${resp.code()})")
                }
                val bytes = resp.body()?.bytes() ?: error("Voice note response was empty")
                val file = File(context.cacheDir, "$cacheKey.mp4")
                file.writeBytes(bytes)
                _uiState.value = _uiState.value.copy(
                    localFilePaths = _uiState.value.localFilePaths + (cacheKey to file.absolutePath)
                )
                ensureWaveform(cacheKey, file.absolutePath)
                startPlayer(file.absolutePath, mediaId)
            }.onFailure {
                _uiState.value = _uiState.value.copy(error = it.toUserMessage("Couldn't load this media. Please try again."), playingMediaId = null)
            }
        }
    }

    /**
     * Shows a WhatsApp-style duration+waveform on a voice bubble before it's
     * ever tapped, matching how a real message looks pre-play. Always the
     * decoy — decoy generation targets the real note's duration already, so
     * this is an accurate stand-in, and unlike the real file it's safe to
     * fetch eagerly (reusable, not a one-time view). Never call this with
     * useRealAudio=true; that would burn the one-time real file just from
     * the bubble rendering.
     */
    fun prefetchVoicePreview(mediaId: String, context: Context) {
        val cacheKey = "fake_$mediaId"
        if (_uiState.value.waveforms.containsKey(cacheKey)) return
        val existingPath = _uiState.value.localFilePaths[cacheKey]
        if (existingPath != null) {
            ensureWaveform(cacheKey, existingPath)
            return
        }
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                val resp = apiService.downloadDecoyVoice("Bearer $token", mediaId)
                if (!resp.isSuccessful) return@runCatching
                val bytes = resp.body()?.bytes() ?: return@runCatching
                val file = File(context.cacheDir, "$cacheKey.mp4")
                file.writeBytes(bytes)
                _uiState.value = _uiState.value.copy(
                    localFilePaths = _uiState.value.localFilePaths + (cacheKey to file.absolutePath)
                )
                ensureWaveform(cacheKey, file.absolutePath)
            }
            // Silent failure is fine here — this is a passive preview, not a
            // user-initiated action; playMedia's own error handling covers
            // the real tap-to-play path.
        }
    }

    /** Decodes the actual recording once per cacheKey — decoy and real audio
     * never share a waveform even for the same media id, matching how their
     * bytes genuinely differ. Cheap enough to run inline; the file is
     * already local by the time this is called. */
    private fun ensureWaveform(cacheKey: String, filePath: String) {
        if (_uiState.value.waveforms.containsKey(cacheKey)) return
        viewModelScope.launch(Dispatchers.IO) {
            val waveform = extractWaveform(filePath)
            _uiState.value = _uiState.value.copy(waveforms = _uiState.value.waveforms + (cacheKey to waveform))
        }
    }

    private fun extractWaveform(filePath: String, bucketCount: Int = 40): VoiceWaveform {
        val fallback = VoiceWaveform(List(bucketCount) { 0.3f }, 0)
        val extractor = MediaExtractor()
        return try {
            extractor.setDataSource(filePath)
            var trackIndex = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val f = extractor.getTrackFormat(i)
                if (f.getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true) {
                    trackIndex = i; format = f; break
                }
            }
            if (trackIndex < 0 || format == null) return fallback
            val durationMs = if (format.containsKey(MediaFormat.KEY_DURATION)) {
                (format.getLong(MediaFormat.KEY_DURATION) / 1000).toInt()
            } else 0
            extractor.selectTrack(trackIndex)
            val codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            codec.configure(format, null, null, 0)
            codec.start()

            val bufferInfo = MediaCodec.BufferInfo()
            val amplitudes = mutableListOf<Float>()
            var inputDone = false
            var outputDone = false
            val timeoutUs = 10_000L

            while (!outputDone) {
                if (!inputDone) {
                    val inIndex = codec.dequeueInputBuffer(timeoutUs)
                    if (inIndex >= 0) {
                        val buffer = codec.getInputBuffer(inIndex)
                        val sampleSize = buffer?.let { extractor.readSampleData(it, 0) } ?: -1
                        if (sampleSize < 0) {
                            codec.queueInputBuffer(inIndex, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            codec.queueInputBuffer(inIndex, 0, sampleSize, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }
                val outIndex = codec.dequeueOutputBuffer(bufferInfo, timeoutUs)
                if (outIndex >= 0) {
                    val outBuffer = codec.getOutputBuffer(outIndex)
                    if (outBuffer != null && bufferInfo.size > 0) {
                        outBuffer.order(ByteOrder.LITTLE_ENDIAN)
                        val shorts = ShortArray(bufferInfo.size / 2)
                        outBuffer.asShortBuffer().get(shorts)
                        if (shorts.isNotEmpty()) {
                            var sum = 0.0
                            for (s in shorts) sum += s.toDouble() * s.toDouble()
                            amplitudes.add(sqrt(sum / shorts.size).toFloat())
                        }
                    }
                    codec.releaseOutputBuffer(outIndex, false)
                    if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
                }
            }
            codec.stop()
            codec.release()

            if (amplitudes.isEmpty()) return VoiceWaveform(fallback.bars, durationMs)
            val bucketSize = (amplitudes.size / bucketCount).coerceAtLeast(1)
            val buckets = amplitudes.chunked(bucketSize).map { it.average().toFloat() }.take(bucketCount)
            val maxVal = buckets.maxOrNull()?.takeIf { it > 0f } ?: 1f
            val normalized = buckets.map { (it / maxVal).coerceIn(0.15f, 1f) }
            val bars = if (normalized.size < bucketCount) normalized + List(bucketCount - normalized.size) { 0.15f } else normalized
            VoiceWaveform(bars, durationMs)
        } catch (e: Exception) {
            fallback
        } finally {
            runCatching { extractor.release() }
        }
    }

    fun seekVoice(positionMs: Int) {
        val mp = mediaPlayer ?: return
        runCatching { mp.seekTo(positionMs) }
        _uiState.value = _uiState.value.copy(playbackPositionMs = positionMs)
    }

    fun cyclePlaybackSpeed() {
        val next = when (_uiState.value.playbackSpeed) {
            1f -> 1.5f
            1.5f -> 2f
            else -> 1f
        }
        _uiState.value = _uiState.value.copy(playbackSpeed = next)
        mediaPlayer?.let { mp ->
            if (mp.isPlaying) runCatching { mp.playbackParams = mp.playbackParams.setSpeed(next) }
        }
    }

    /**
     * Decoy-first, matching openDocument()'s pattern: locked shows a stand-in
     * still photo (fetched from the server's decoy-image endpoint, same one
     * whether the real attachment is a photo or a video — no fake-video
     * exists), unlocked fetches the real file (one-time view, server deletes
     * it after this read). Each state gets its own cache key so an earlier
     * decoy view is never mistaken for the real file once unlocked.
     */
    fun downloadImageForDisplay(mediaId: String, context: Context) {
        val useReal = _uiState.value.unlockedIds.contains("media_$mediaId")
        val cacheKey = "${if (useReal) "imgreal" else "imgdecoy"}_$mediaId"
        if (_uiState.value.localFilePaths.containsKey(cacheKey)) return
        // Decoy stills never change for a given mediaId and are what anyone
        // sees, so reuse the copy already on disk from an earlier visit —
        // re-opening the chat shows the photo instantly, no re-download.
        if (!useReal) {
            val cached = File(context.cacheDir, "$cacheKey.jpg")
            if (cached.exists() && cached.length() > 0) {
                _uiState.value = _uiState.value.copy(
                    localFilePaths = _uiState.value.localFilePaths + (cacheKey to cached.absolutePath)
                )
                return
            }
        }
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                val resp = if (useReal) {
                    apiService.downloadMedia("Bearer $token", mediaId)
                } else {
                    apiService.downloadDecoyImage("Bearer $token", mediaId)
                }
                val bytes = resp.body()?.bytes() ?: return@launch
                val file = File(context.cacheDir, "$cacheKey.jpg")
                file.writeBytes(bytes)
                _uiState.value = _uiState.value.copy(
                    localFilePaths = _uiState.value.localFilePaths + (cacheKey to file.absolutePath)
                )
            }
        }
    }

    /**
     * Opens a document attachment. Locked: fetches and opens the generated decoy
     * (cached server-side, safe to reopen). Unlocked: fetches the real file —
     * a one-time view the server deletes after this single read — and opens that
     * instead. Each state gets its own cache key so an earlier decoy view is never
     * mistaken for the real file once the screen is unlocked.
     */
    // Decoy/real document bytes, in memory only — never written to disk, matching
    // desktop's data:-URL iframe approach. Not exposed via StateFlow: ByteArray
    // isn't something Compose should be diffing on every recomposition; the UI
    // reads it once via getDocumentBytes() when viewingDocumentKey changes.
    private val documentBytesCache = mutableMapOf<String, ByteArray>()

    /**
     * Opens a document attachment in the in-app viewer. Locked: shows the
     * generated decoy. Unlocked (this specific document's key is in
     * unlockedIds): fetches the real file — a one-time view the server deletes
     * after this single read. Each state has its own cache key, kept in memory
     * for the rest of this screen session, so re-tapping after the first real
     * view re-renders from memory instead of hitting the server's 410 wall.
     */
    fun openDocument(mediaId: String) {
        val useReal = _uiState.value.unlockedIds.contains("media_$mediaId")
        val cacheKey = "${if (useReal) "docreal" else "docdecoy"}_$mediaId"
        if (documentBytesCache.containsKey(cacheKey)) {
            _uiState.value = _uiState.value.copy(viewingDocumentKey = cacheKey)
            return
        }
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                val resp = if (useReal) {
                    apiService.downloadMedia("Bearer $token", mediaId, preview = "pdf")
                } else {
                    apiService.downloadDecoyFile("Bearer $token", mediaId)
                }
                if (!resp.isSuccessful) {
                    // Used to return silently here, so the tap looked dead or blank.
                    _uiState.value = _uiState.value.copy(error = when (resp.code()) {
                        410 -> "This document has expired and is no longer available."
                        404 -> "This document was removed."
                        403 -> "You don't have access to this document."
                        else -> "Couldn't open this document (error ${resp.code()}). Please try again."
                    })
                    return@launch
                }
                val bytes = resp.body()?.bytes()
                if (bytes == null || bytes.isEmpty()) {
                    _uiState.value = _uiState.value.copy(error = "This document is empty or couldn't be downloaded.")
                    return@launch
                }
                documentBytesCache[cacheKey] = bytes
                _uiState.value = _uiState.value.copy(viewingDocumentKey = cacheKey)
            }.onFailure {
                _uiState.value = _uiState.value.copy(error = it.toUserMessage("Couldn't open this document. Please try again."))
            }
        }
    }

    fun getDocumentBytes(cacheKey: String): ByteArray? = documentBytesCache[cacheKey]

    fun closeDocumentViewer() {
        val key = _uiState.value.viewingDocumentKey
        _uiState.value = _uiState.value.copy(viewingDocumentKey = null)
        if (key == null || !key.startsWith("docreal_")) return

        // The real file is a one-time view: the server deleted it — and retired
        // the message with it — on that single read. Keeping the bubble (and the
        // decoded bytes) around meant a document never disappeared after being
        // read; it just quietly stopped being the real thing. Drop both.
        val mediaId = key.removePrefix("docreal_")
        val me = _uiState.value.currentUsername
        val item = _uiState.value.mediaItems.firstOrNull { it.mediaId == mediaId }
        if (item != null && item.sender == me) return  // our own attachment, not "read by the recipient"

        documentBytesCache.remove(key)
        documentBytesCache.remove("docdecoy_$mediaId")
        _uiState.value = _uiState.value.copy(
            mediaItems = _uiState.value.mediaItems.filterNot { it.mediaId == mediaId },
        )
    }

    private fun startPlayer(filePath: String, mediaId: String) {
        positionJob?.cancel()
        mediaPlayer?.release()
        mediaPlayer = null
        _uiState.value = _uiState.value.copy(playingMediaId = mediaId, playbackPositionMs = 0)
        runCatching {
            mediaPlayer = MediaPlayer().apply {
                setDataSource(filePath)
                setOnCompletionListener {
                    positionJob?.cancel()
                    _uiState.value = _uiState.value.copy(playingMediaId = null, playbackPositionMs = 0)
                }
                prepare()
                runCatching { playbackParams = playbackParams.setSpeed(_uiState.value.playbackSpeed) }
                start()
            }
            positionJob = viewModelScope.launch {
                while (isActive) {
                    delay(80)
                    val mp = mediaPlayer ?: break
                    val pos = runCatching { mp.currentPosition }.getOrNull() ?: break
                    _uiState.value = _uiState.value.copy(playbackPositionMs = pos)
                }
            }
        }.onFailure {
            _uiState.value = _uiState.value.copy(error = it.toUserMessage("Couldn't play this media. Please try again."), playingMediaId = null)
        }
    }

    fun stopPlayback() {
        positionJob?.cancel()
        positionJob = null
        mediaPlayer?.release()
        mediaPlayer = null
        _uiState.value = _uiState.value.copy(playingMediaId = null, playbackPositionMs = 0)
    }

    fun markRead(messageId: Int) {
        viewModelScope.launch {
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching { apiService.markRead("Bearer $token", messageId) }
        }
    }

    fun getCombinedItems(): List<ChatItem> {
        val s = _uiState.value
        if (groupId != null) {
            // Group attachments come back as group messages whose content is the
            // stored media id — render them as media bubbles, like desktop.
            val (media, text) = s.messages.partition { !it.isDeleted && isGroupMediaMessage(it) }
            return (text.map { ChatItem.TextMessage(it) } +
                    media.map { ChatItem.MediaMessage(groupMessageToMedia(it)) } +
                    s.pendingUploads.map { ChatItem.Pending(it) })
                .sortedBy { it.timestamp ?: "" }
        }
        return (s.messages.filter { !isMediaFilenameMessage(it, s.mediaItems) }
                    .map { ChatItem.TextMessage(it) } +
                s.mediaItems.map { ChatItem.MediaMessage(it) } +
                s.pendingUploads.map { ChatItem.Pending(it) })
            .sortedBy { it.timestamp ?: "" }
    }

    private fun isGroupMediaMessage(m: Message): Boolean {
        val ct = m.contentType ?: return false
        if (m.content.isNullOrBlank()) return false
        return ct.startsWith("media/") || ct.startsWith("image/") || ct.startsWith("video/") ||
            ct.startsWith("audio/") || ct.startsWith("application/")
    }

    private fun groupMessageToMedia(m: Message): MediaItem {
        val ct = m.contentType ?: "media/raw"
        val mediaType = when {
            ct == "media/voice" || ct.startsWith("audio/") -> "voice"
            ct.startsWith("image/") -> "photo"
            ct.startsWith("video/") -> "video"
            else -> "raw"
        }
        val id = m.content.orEmpty()
        return MediaItem(
            id = m.id, mediaId = id, filename = id, mediaType = mediaType, contentType = ct,
            sender = m.sender, timestamp = m.timestamp,
        )
    }

    // Media uploads produce a companion text message whose content is just the
    // stored filename (e.g. "40a98e3e-….jpg") — the media bubble already renders
    // the attachment, so hide these.
    private val mediaFilenameRegex = Regex(
        "^(upload_\\d+|voice_[0-9a-fA-F-]+|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\\.(jpg|jpeg|jfif|pjpeg|png|gif|webp|bmp|heic|heif|avif|mp4|mov|m4v|webm|3gp|m4a|aac|ogg|opus|wav|mp3)$",
        RegexOption.IGNORE_CASE,
    )

    private fun isMediaFilenameMessage(message: Message, mediaItems: List<MediaItem>): Boolean {
        val content = message.content?.trim().orEmpty()
        if (content.isEmpty()) return false
        if (mediaItems.any { it.filename == content }) return true
        return mediaFilenameRegex.matches(content)
    }

    private fun observeWebSocket() {
        viewModelScope.launch {
            presenceService.events.collect { event ->
                val d = event.data
                when (event.type) {
                    // Sent by the server on every (re)connect. Anything that
                    // arrived while the socket was down was never pushed, so
                    // reload to catch up instead of waiting for a reopen.
                    "connected" -> loadMessages()
                    // Someone changed their bio: update the header live.
                    "profile_updated" -> {
                        val data = d ?: return@collect
                        val who = data.get("username")?.takeIf { !it.isJsonNull }?.asString ?: return@collect
                        val cur = _uiState.value.people[who] ?: com.dilarion.app.data.model.UserInfo(username = who)
                        _uiState.value = _uiState.value.copy(
                            people = _uiState.value.people + (who to cur.copy(
                                bio = data.get("bio")?.takeIf { !it.isJsonNull }?.asString,
                                jobTitle = data.get("job_title")?.takeIf { !it.isJsonNull }?.asString ?: cur.jobTitle,
                            )),
                        )
                    }
                    "typing" -> {
                        if (groupId == null && event.sender == peerUsername) {
                            setPeerTyping(event.isTyping == true)
                        }
                    }
                    "new_message" -> {
                        if (groupId == null && d?.get("sender_username")?.asString == peerUsername) setPeerTyping(false)
                        if (groupId == null && d != null) {
                            val sender = d.get("sender_username")?.asString
                            val recipient = d.get("recipient_username")?.asString
                            val me = _uiState.value.currentUsername
                            if (sender != null &&
                                (sender == peerUsername || (sender == me && recipient == peerUsername))) {
                                // Show optimistic incoming bubble; loadMessages() fills real content
                                val ts = d.get("timestamp")?.asString ?: java.time.Instant.now().toString()
                                val msgId = d.get("message_id")?.asInt ?: 0
                                val existing = _uiState.value.messages
                                if (msgId == 0 || existing.none { it.id == msgId }) {
                                    val placeholder = Message(
                                        id = msgId,
                                        sender = sender,
                                        recipient = recipient,
                                        content = null, // filled by loadMessages()
                                        timestamp = ts,
                                    )
                                    _uiState.value = _uiState.value.copy(
                                        messages = (existing + placeholder).sortedBy { it.timestamp }
                                    )
                                }
                            }
                        }
                        loadMessages()
                    }
                    "new_group_message" -> {
                        if (groupId != null && d != null) {
                            val evtGroupId = d.get("group_id")?.asInt
                            if (evtGroupId == null || evtGroupId == groupId) {
                                val sender = d.get("sender_username")?.asString
                                val ts = d.get("timestamp")?.asString ?: java.time.Instant.now().toString()
                                val msgId = d.get("message_id")?.asInt ?: 0
                                val existing = _uiState.value.messages
                                if (msgId == 0 || existing.none { it.id == msgId }) {
                                    val placeholder = Message(
                                        id = msgId,
                                        sender = sender,
                                        content = null,
                                        groupId = groupId,
                                        timestamp = ts,
                                    )
                                    _uiState.value = _uiState.value.copy(
                                        messages = (existing + placeholder).sortedBy { it.timestamp }
                                    )
                                }
                            }
                        }
                        loadMessages()
                    }
                    "new_media" -> if (groupId == null) loadMedia()
                    // Sent when a message is deleted, and when a one-time media
                    // message is burned after its recipient read it.
                    "message_deleted" -> {
                        val msgId = d?.get("message_id")?.asInt
                        if (msgId != null) {
                            // Deleted for everyone — leave the "This message was deleted" tombstone.
                            _uiState.value = _uiState.value.copy(
                                messages = _uiState.value.messages.map { if (it.id == msgId) it.copy(isDeleted = true) else it },
                            )
                        }
                        if (groupId == null) loadMedia()
                    }
                    "group_updated" -> {
                        val gid = d?.get("group_id")?.asInt
                        if (d != null && gid != null && gid == groupId) {
                            loadGroupMembers(gid)
                            val ev = d.get("event")?.asString
                            if (ev == "deleted" || ev == "removed") {
                                _uiState.value = _uiState.value.copy(groupGone = true)
                            }
                        }
                    }
                }
            }
        }
    }

    // ── Copilot ──────────────────────────────────────────────────────────────────
    // Summarize/suggest-reply need bulk plaintext, which decryptMessageText will
    // hand over on just the device key — no master token required. Reusing the
    // same per-item unlock() gate (targetKey "copilot_summarize"/"copilot_suggest")
    // re-adds the ceremony so a device without the token can't get a plaintext
    // summary that bypasses deniability, matching desktop's MasterTokenPromptModal.

    private fun textContentType(m: Message) =
        m.contentType != "private_tagged"

    private fun isEncryptedMessage(m: Message) =
        m.contentType == "encrypted" || m.encryptedKey != null || m.iv != null

    fun requireMasterTokenSet(): Boolean {
        if (_uiState.value.savedMasterToken != null) return true
        _uiState.value = _uiState.value.copy(error = "Set up a master token first to use this.")
        return false
    }

    fun clearCopilotResult() { _uiState.value = _uiState.value.copy(copilotResult = null) }
    fun clearReplySuggestions() { _uiState.value = _uiState.value.copy(replySuggestions = null) }

    fun summarizeThread() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Thread summary", true, null, null))
            val token = sessionManager.sessionToken.first() ?: return@launch
            val me = _uiState.value.currentUsername
            val recent = _uiState.value.messages.filter { !it.isDeleted && textContentType(it) }.takeLast(40)
            val lines = mutableListOf<String>()
            for (m in recent) {
                val who = if (m.sender == me) "You" else (m.sender ?: "?")
                if (isEncryptedMessage(m)) {
                    val text = decryptMessageText(m) ?: continue
                    lines.add("$who: $text")
                } else if (!m.content.isNullOrBlank()) {
                    lines.add("$who: ${m.content}")
                }
            }
            if (lines.isEmpty()) {
                _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Thread summary", false, "Nothing to summarize yet.", null))
                return@launch
            }
            runCatching { apiService.copilotSummarize("Bearer $token", CopilotSummarizeRequest(lines.joinToString("\n"))) }
                .onSuccess { resp ->
                    val summary = resp.body()?.summary
                    _uiState.value = _uiState.value.copy(
                        copilotResult = CopilotResultUi("Thread summary", false, if (summary == null) "Copilot couldn't summarize that" else null, summary),
                    )
                }
                .onFailure {
                    _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Thread summary", false, it.toUserMessage("Couldn't summarize this thread. Please try again."), null))
                }
        }
    }

    fun suggestReply() {
        val me = _uiState.value.currentUsername
        val lastFromOther = _uiState.value.messages.lastOrNull { it.sender != me && !it.isDeleted && textContentType(it) } ?: return
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(suggestLoading = true, replySuggestions = null)
            val token = sessionManager.sessionToken.first() ?: return@launch
            val contextText = if (isEncryptedMessage(lastFromOther)) {
                decryptMessageText(lastFromOther)
            } else {
                lastFromOther.content
            }
            if (contextText == null) {
                _uiState.value = _uiState.value.copy(suggestLoading = false, error = "Could not decrypt that message to suggest a reply")
                return@launch
            }
            runCatching { apiService.copilotCompose("Bearer $token", CopilotComposeRequest(contextText)) }
                .onSuccess { resp ->
                    _uiState.value = _uiState.value.copy(suggestLoading = false, replySuggestions = resp.body()?.suggestions)
                }
                .onFailure {
                    _uiState.value = _uiState.value.copy(suggestLoading = false, error = it.toUserMessage("Copilot couldn't draft a reply. Please try again."))
                }
        }
    }

    /** Translate needs no fresh master-token gate — it only ever operates on text
     * already revealed in the UI (decryptedTexts / plain content), same as desktop. */
    fun translateMessage(text: String, targetLanguage: String) {
        viewModelScope.launch {
            val title = "Translation ($targetLanguage)"
            _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi(title, true, null, null))
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching { apiService.copilotTranslate("Bearer $token", CopilotTranslateRequest(text, targetLanguage)) }
                .onSuccess { resp ->
                    val translated = resp.body()?.translated
                    _uiState.value = _uiState.value.copy(
                        copilotResult = CopilotResultUi(title, false, if (translated == null) "Copilot couldn't translate that" else null, translated),
                    )
                }
                .onFailure {
                    _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi(title, false, it.toUserMessage("Couldn't translate this message. Please try again."), null))
                }
        }
    }

    /** Only reachable once the document's already been unlocked (master-token
     * revealed) to view — no separate gate needed, matching desktop. */
    fun askDocumentQuestion(documentBytes: ByteArray, question: String) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Document Q&A", true, null, null))
            val token = sessionManager.sessionToken.first() ?: return@launch
            val documentText = runCatching { String(documentBytes, Charsets.UTF_8) }.getOrNull()
            if (documentText == null) {
                _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Document Q&A", false, "Couldn't read this document as text", null))
                return@launch
            }
            runCatching { apiService.copilotDocumentQA("Bearer $token", CopilotDocumentQARequest(documentText, question)) }
                .onSuccess { resp ->
                    val answer = resp.body()?.answer
                    _uiState.value = _uiState.value.copy(
                        copilotResult = CopilotResultUi("Document Q&A", false, if (answer == null) "Copilot couldn't answer that" else null, answer),
                    )
                }
                .onFailure {
                    _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Document Q&A", false, it.toUserMessage("Couldn't answer that. Please try again."), null))
                }
        }
    }

    /** Transcribes whichever audio (decoy or real) is currently cached for this
     * voice note — same "operates on whatever's loaded" model as desktop. */
    fun transcribeVoiceNote(mediaId: String, useRealAudio: Boolean) {
        val cacheKey = "${if (useRealAudio) "real" else "fake"}_$mediaId"
        val path = _uiState.value.localFilePaths[cacheKey]
        if (path == null) {
            _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Transcript", false, "Play the voice note first", null))
            return
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Transcript", true, null, null))
            val token = sessionManager.sessionToken.first() ?: return@launch
            runCatching {
                val file = File(path)
                val body = file.asRequestBody("audio/mp4".toMediaTypeOrNull())
                val part = MultipartBody.Part.createFormData("file", file.name, body)
                apiService.copilotTranscribe("Bearer $token", part)
            }.onSuccess { resp ->
                val text = resp.body()?.transcript
                _uiState.value = _uiState.value.copy(
                    copilotResult = if (text == null) CopilotResultUi("Transcript", false, "Failed to transcribe", null)
                    else CopilotResultUi("Transcript", false, null, text.ifBlank { "No speech detected." }),
                )
            }.onFailure {
                _uiState.value = _uiState.value.copy(copilotResult = CopilotResultUi("Transcript", false, it.toUserMessage("Couldn't transcribe this recording. Please try again."), null))
            }
        }
    }

    fun clearError() { _uiState.value = _uiState.value.copy(error = null) }

    // ── Typing indicator (1:1 chats) ──────────────────────────────────────────
    private var typingSent = false
    private var typingStopJob: kotlinx.coroutines.Job? = null
    private var peerTypingExpiry: kotlinx.coroutines.Job? = null

    /** Call on every keystroke in the message box. */
    fun onInputChanged(text: String) {
        if (groupId != null || peerUsername.isBlank()) return
        if (text.isBlank()) { sendTypingStop(); return }
        if (!typingSent) {
            typingSent = presenceService.sendJson(mapOf("type" to "typing", "recipient" to peerUsername, "is_typing" to true))
        }
        typingStopJob?.cancel()
        typingStopJob = viewModelScope.launch {
            kotlinx.coroutines.delay(2_000)
            sendTypingStop()
        }
    }

    fun sendTypingStop() {
        typingStopJob?.cancel()
        typingStopJob = null
        if (typingSent && groupId == null && peerUsername.isNotBlank()) {
            presenceService.sendJson(mapOf("type" to "typing", "recipient" to peerUsername, "is_typing" to false))
        }
        typingSent = false
    }

    private fun setPeerTyping(typing: Boolean) {
        _uiState.value = _uiState.value.copy(peerTyping = typing)
        // A lost "stopped typing" event must not leave the label up forever.
        peerTypingExpiry?.cancel()
        if (typing) {
            peerTypingExpiry = viewModelScope.launch {
                kotlinx.coroutines.delay(6_000)
                _uiState.value = _uiState.value.copy(peerTyping = false)
            }
        }
    }

    override fun onCleared() {
        sendTypingStop()
        super.onCleared()
        timerJob?.cancel()
        runCatching { mediaRecorder?.stop() }
        mediaRecorder?.release()
        mediaPlayer?.release()
    }
}
