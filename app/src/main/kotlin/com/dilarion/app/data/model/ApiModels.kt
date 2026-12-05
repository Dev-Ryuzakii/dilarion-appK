package com.dilarion.app.data.model

import com.google.gson.annotations.SerializedName

// ─── Auth ─────────────────────────────────────────────────────────────────────

data class LoginRequest(
    val username: String,
    val token: String,
    /** Device identity — the server allows one signed-in phone per account. */
    @SerializedName("device_id") val deviceId: String? = null,
    @SerializedName("device_name") val deviceName: String? = null,
    val platform: String? = "android",
)

data class LoginResponse(
    @SerializedName("token")    val sessionToken: String?,
    val username: String,
    @SerializedName("is_admin") val isAdmin: Boolean = false,
    @SerializedName("onboarding_required") val onboardingRequired: Boolean = false,
)

/** In-app account activation with the one-time code from the invitation email/SMS. */
data class ActivationRequest(
    @SerializedName("invitation_code") val invitationCode: String,
    val token: String,
)

data class ActivationResponse(
    val username: String,
    val token: String,
    @SerializedName("onboarding_required") val onboardingRequired: Boolean = false,
    @SerializedName("recovery_code") val recoveryCode: String? = null,
)

/** Mandatory first-run profile for invited staff — the photo must be a live camera capture. */
data class OnboardingProfileRequest(
    @SerializedName("job_title") val jobTitle: String,
    val address: String,
    @SerializedName("emergency_contact_name") val emergencyContactName: String,
    @SerializedName("emergency_contact_phone") val emergencyContactPhone: String,
    @SerializedName("camera_image_base64") val cameraImageBase64: String,
    @SerializedName("captured_at") val capturedAt: String,
    @SerializedName("camera_attestation") val cameraAttestation: Boolean = true,
)

data class UpdatePublicKeyRequest(
    @SerializedName("public_key") val publicKey: String,
)

// ─── Self-service signup / recovery code ───────────────────────────────────────
// Open signup, no verification (deliberate for this deployment). Every
// recovery_code in a response is shown to the account holder exactly once —
// it is never retrievable again after that response.

data class SignUpRequest(
    val username: String,
    @SerializedName("phone_number") val phoneNumber: String,
    val token: String,
)

data class SignUpResponse(
    val username: String,
    @SerializedName("phone_number") val phoneNumber: String,
    @SerializedName("recovery_code") val recoveryCode: String,
)

data class RecoveryCodeResetRequest(
    val username: String,
    @SerializedName("recovery_code") val recoveryCode: String,
    @SerializedName("new_token") val newToken: String,
)

data class ResetEmailCodeRequest(val email: String)

data class AccessResetRequest(
    val email: String,
    val code: String,
    val reason: String,
    val confirm: Boolean,
)

data class RecoveryCodeResetResponse(
    val username: String,
    @SerializedName("recovery_code") val recoveryCode: String,
)

data class RecoveryCodeRegenerateResponse(
    @SerializedName("recovery_code") val recoveryCode: String,
    val emailed: Boolean = false,
)

data class UsernameUpdateRequest(
    @SerializedName("new_username") val newUsername: String,
)

data class UsernameUpdateResponse(
    val username: String,
)

// ─── Multi-device linking ──────────────────────────────────────────────────────

data class DeviceRegisterRequest(
    @SerializedName("public_key") val publicKey: String,
    val platform: String,
    @SerializedName("device_name") val deviceName: String? = null,
)

data class DeviceRegisterResponse(
    @SerializedName("device_uuid") val deviceUuid: String,
    val platform: String? = null,
)

data class DeviceLinkApproveRequest(
    val nonce: String,
)

data class DeviceKey(
    @SerializedName("device_uuid") val deviceUuid: String,
    @SerializedName("public_key") val publicKey: String,
    val platform: String? = null,
)

data class UserDevicesResponse(
    val devices: List<DeviceKey> = emptyList(),
)

data class MyDevice(
    @SerializedName("device_uuid") val deviceUuid: String,
    val platform: String = "",
    @SerializedName("device_name") val deviceName: String? = null,
    @SerializedName("created_at") val createdAt: String? = null,
    @SerializedName("last_seen") val lastSeen: String? = null,
)

data class MyDevicesResponse(
    val devices: List<MyDevice> = emptyList(),
)

// ─── Messages ─────────────────────────────────────────────────────────────────

data class MessageReaction(
    val emoji: String,
    val count: Int = 0,
    @SerializedName("reacted_by_me") val reactedByMe: Boolean = false,
)

data class Message(
    val id: Int = 0,
    val sender: String? = null,
    val recipient: String? = null,
    val content: String? = null,
    @SerializedName("content_type")          val contentType: String? = null,
    val timestamp: String? = null,
    val read: Boolean = false,
    val delivered: Boolean = false,
    @SerializedName("group_id")              val groupId: Int? = null,
    @SerializedName("decoy_content")         val decoyContent: String? = null,
    @SerializedName("encrypted_key")         val encryptedKey: String? = null,
    val iv: String? = null,
    @SerializedName("is_admin_announcement") val isAdminAnnouncement: Boolean = false,
    val reactions: List<MessageReaction>? = null,
    @SerializedName("reply_to_message_id")        val replyToMessageId: Int? = null,
    @SerializedName("forwarded_from_message_id")  val forwardedFromMessageId: Int? = null,
    @SerializedName("is_edited")  val isEdited: Boolean = false,
    @SerializedName("is_deleted") val isDeleted: Boolean = false,
    @SerializedName("is_pinned")  val isPinned: Boolean = false,
    val mentions: List<String>? = null,
    @SerializedName("thread_root_id") val threadRootId: Int? = null,
    @SerializedName("thread_reply_count") val threadReplyCount: Int = 0,
)

data class ReactionRequest(val emoji: String)

data class StarredMessagesResponse(
    val messages: List<Message> = emptyList(),
    val count: Int = 0,
)

data class MessageEditRequest(
    val message: String,
    @SerializedName("encrypted_key") val encryptedKey: String? = null,
    val iv: String? = null,
    @SerializedName("decoy_content") val decoyContent: String? = null,
)

data class InboxResponse(
    val messages: List<Message>,
    val count: Int = 0,
)

// ─── Copilot ───────────────────────────────────────────────────────────────
// Opt-in, client-triggered, ephemeral: the backend only ever sees exactly
// what's handed to it for one request (already-decrypted text the client
// chose to share) — never pulled from history automatically, nothing stored.

data class CopilotSummarizeRequest(val text: String)
data class CopilotSummarizeResponse(val summary: String?)

data class CopilotComposeRequest(val context: String, val instruction: String? = null)
data class CopilotComposeResponse(val suggestions: List<String>?)

data class CopilotDocumentQARequest(
    @SerializedName("document_text") val documentText: String,
    val question: String,
)
data class CopilotDocumentQAResponse(val answer: String?)

data class CopilotTranslateRequest(
    val text: String,
    @SerializedName("target_language") val targetLanguage: String,
)
data class CopilotTranslateResponse(val translated: String?)

data class CopilotTranscribeResponse(val transcript: String?)

data class GroupMessagesResponse(
    val messages: List<Message>,
    val count: Int = 0,
)

// Send DM: POST /messages/send → {username, message}
data class SendDmRequest(
    val username: String,
    val message: String,
    @SerializedName("encrypted_key") val encryptedKey: String? = null,
    val iv: String? = null,
    @SerializedName("decoy_content") val decoyContent: String? = null,
    @SerializedName("reply_to_message_id") val replyToMessageId: Int? = null,
    @SerializedName("forwarded_from_message_id") val forwardedFromMessageId: Int? = null,
    val mentions: List<String>? = null,
    // Omit for normal text — "gif"/"sticker" still go through the same
    // encryption/decoy pipeline, just render differently client-side.
    @SerializedName("content_type") val contentType: String? = null,
)

// Send group: POST /messages/group/send → {group_id, message, addressed_to_username?}
data class SendGroupMessageRequest(
    @SerializedName("group_id") val groupId: Int,
    val message: String,
    @SerializedName("addressed_to_username") val addressedToUsername: String? = null,
    @SerializedName("encrypted_key") val encryptedKey: String? = null,
    val iv: String? = null,
    @SerializedName("decoy_content") val decoyContent: String? = null,
    @SerializedName("reply_to_message_id") val replyToMessageId: Int? = null,
    @SerializedName("forwarded_from_message_id") val forwardedFromMessageId: Int? = null,
    val mentions: List<String>? = null,
    @SerializedName("content_type") val contentType: String? = null,
    @SerializedName("thread_root_id") val threadRootId: Int? = null,
)

// ─── GIF (GIPHY proxy) ──────────────────────────────────────────────────────

data class GifResult(
    val id: String,
    val title: String? = null,
    val url: String? = null,
    @SerializedName("preview_url") val previewUrl: String? = null,
    val width: Int? = null,
    val height: Int? = null,
)

data class GifSearchResponse(
    val results: List<GifResult> = emptyList(),
)

// ─── Tasks ────────────────────────────────────────────────────────────────────

data class TaskAssigneeItem(
    @SerializedName("user_id") val userId: Int,
    val username: String,
    val status: String,
    @SerializedName("assigned_at") val assignedAt: String? = null,
    @SerializedName("completed_at") val completedAt: String? = null,
)

data class TaskGroupMemberItem(
    @SerializedName("user_id") val userId: Int,
    val username: String,
    @SerializedName("report_text") val reportText: String? = null,
    val submitted: Boolean = false,
    @SerializedName("report_submitted_at") val reportSubmittedAt: String? = null,
)

data class TaskBreakoutGroupItem(
    @SerializedName("group_id") val groupId: Int,
    val name: String? = null,
    @SerializedName("member_usernames") val memberUsernames: List<String> = emptyList(),
    val members: List<TaskGroupMemberItem> = emptyList(),
    @SerializedName("report_text") val reportText: String? = null,
    @SerializedName("has_report") val hasReport: Boolean = false,
    @SerializedName("report_submitted_by") val reportSubmittedBy: String? = null,
    @SerializedName("report_submitted_at") val reportSubmittedAt: String? = null,
)

data class TaskItem(
    @SerializedName("task_id") val taskId: Int,
    val title: String,
    val description: String? = null,
    @SerializedName("due_at") val dueAt: String? = null,
    val status: String,
    /** urgent / high / normal / low */
    val priority: String? = "normal",
    @SerializedName("is_breakout") val isBreakout: Boolean = false,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("created_by") val createdBy: String? = null,
    @SerializedName("created_at") val createdAt: String? = null,
    val assignees: List<TaskAssigneeItem> = emptyList(),
    @SerializedName("breakout_groups") val breakoutGroups: List<TaskBreakoutGroupItem> = emptyList(),
    @SerializedName("compiled_report") val compiledReport: String? = null,
    @SerializedName("compiled_report_at") val compiledReportAt: String? = null,
    @SerializedName("compiled_sections") val compiledSections: List<TaskCompiledSection> = emptyList(),
    @SerializedName("report_tree") val reportTree: List<TaskReportTreeTeam> = emptyList(),
    val recurrence: String? = null,
    @SerializedName("skipped_assignees") val skippedAssignees: List<SkippedAssignee> = emptyList(),
)

/** Someone the server couldn't assign on create/add, with the reason why. */
data class SkippedAssignee(
    val username: String = "",
    val reason: String = "",
)

/** One part of the AI-compiled report, tagged with the team(s) it came from. */
data class TaskCompiledSection(
    val heading: String = "",
    val body: String = "",
    val sources: List<String> = emptyList(),
)

/** Report tree node: a breakout team, its staff, and the compiled sections it fed. */
data class TaskReportTreeTeam(
    @SerializedName("group_id") val groupId: Int,
    @SerializedName("team_name") val teamName: String,
    val staff: List<TaskReportTreeStaff> = emptyList(),
    @SerializedName("has_report") val hasReport: Boolean = false,
    @SerializedName("report_submitted_by") val reportSubmittedBy: String? = null,
    val sections: List<TaskReportTreeSection> = emptyList(),
)

data class TaskReportTreeStaff(
    val username: String,
    val submitted: Boolean = false,
    @SerializedName("report_submitted_at") val reportSubmittedAt: String? = null,
    val sections: List<TaskReportTreeSection> = emptyList(),
)

data class TaskReportTreeSection(val index: Int, val heading: String)

data class TaskListResponse(
    val tasks: List<TaskItem> = emptyList(),
    val count: Int = 0,
)

data class TaskBreakoutGroupCreate(
    val name: String,
    val usernames: List<String>,
)

data class TaskCreateRequest(
    val title: String,
    val description: String? = null,
    @SerializedName("due_at") val dueAt: String? = null,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("assignee_usernames") val assigneeUsernames: List<String> = emptyList(),
    @SerializedName("is_breakout") val isBreakout: Boolean = false,
    @SerializedName("breakout_groups") val breakoutGroups: List<TaskBreakoutGroupCreate>? = null,
    val recurrence: String? = null,
    val priority: String = "normal",
)

data class TaskUpdateRequest(
    val title: String? = null,
    val description: String? = null,
    @SerializedName("due_at") val dueAt: String? = null,
    @SerializedName("clear_due_at") val clearDueAt: Boolean = false,
    val priority: String? = null,
)

data class TaskStatusUpdateRequest(val status: String)

data class TaskAssigneesAddRequest(
    val usernames: List<String>,
    @SerializedName("group_name") val groupName: String? = null,
)

data class TaskGroupReportSubmitRequest(@SerializedName("report_text") val reportText: String)

data class ConferenceMessagesResponse(
    val messages: List<Message>,
    val count: Int = 0,
)

// Send in-meeting chat: POST /messages/conference/send → {conference_id, message}
data class SendConferenceMessageRequest(
    @SerializedName("conference_id") val conferenceId: Int,
    val message: String,
    @SerializedName("encrypted_key") val encryptedKey: String? = null,
    val iv: String? = null,
    @SerializedName("decoy_content") val decoyContent: String? = null,
)

data class GroupMember(
    @SerializedName("user_id") val userId: Int,
    val username: String,
    val role: String,
    @SerializedName("joined_at") val joinedAt: String,
)

data class SendMessageResponse(
    @SerializedName("message_id") val messageId: Int? = null,
    val status: String = "",
    val message: String = "",
)

// ─── Groups ───────────────────────────────────────────────────────────────────

data class Group(
    val id: Int,
    val name: String,
    val description: String? = null,
    @SerializedName("created_at")   val createdAt: String,
    @SerializedName("created_by")   val createdBy: Int = 0,
    @SerializedName("member_count") val memberCount: Int = 0,
    /** Group-wide disappearing-message timer in hours; null = off. */
    @SerializedName("disappear_after_hours") val disappearAfterHours: Int? = null,
    /** The viewer's role in this group ("admin" / "member"). */
    @SerializedName("my_role") val myRole: String? = null,
    val kind: String? = null,
    val topic: String? = null,
    val visibility: String? = null,
    @SerializedName("posting_policy") val postingPolicy: String? = null,
    @SerializedName("is_archived") val isArchived: Boolean = false,
    @SerializedName("unread_count") val unreadCount: Int = 0,
)

data class Channel(
    val id: Int,
    val name: String,
    val topic: String? = null,
    val description: String? = null,
    val visibility: String = "private",
    @SerializedName("posting_policy") val postingPolicy: String = "everyone",
    @SerializedName("is_archived") val isArchived: Boolean = false,
    @SerializedName("member_count") val memberCount: Int = 0,
    @SerializedName("my_role") val myRole: String? = null,
    @SerializedName("unread_count") val unreadCount: Int = 0,
)

data class CreateChannelRequest(
    val name: String,
    val topic: String? = null,
    val description: String? = null,
    val visibility: String = "public",
    @SerializedName("posting_policy") val postingPolicy: String = "everyone",
    val members: List<String> = emptyList(),
)

data class CreateGroupRequest(
    val name: String,
    val members: List<String>,
    val description: String? = null,
    @SerializedName("disappear_after_hours") val disappearAfterHours: Int? = null,
)

/** Group-admin edit. Omitted (null) fields are left alone; clearDisappear turns the timer off. */
data class GroupUpdateRequest(
    val name: String? = null,
    val description: String? = null,
    @SerializedName("disappear_after_hours") val disappearAfterHours: Int? = null,
    @SerializedName("clear_disappear") val clearDisappear: Boolean = false,
)

data class GroupInvite(
    @SerializedName("group_id") val groupId: Int,
    @SerializedName("invite_code") val inviteCode: String,
    @SerializedName("invite_link") val inviteLink: String,
    @SerializedName("qr_payload") val qrPayload: String,
)

data class GroupInvitePreview(
    @SerializedName("group_id") val groupId: Int,
    val name: String,
    val description: String? = null,
    @SerializedName("member_count") val memberCount: Int = 0,
    @SerializedName("disappear_after_hours") val disappearAfterHours: Int? = null,
    @SerializedName("already_member") val alreadyMember: Boolean = false,
    @SerializedName("mutual_count") val mutualCount: Int = 0,
    val mutuals: List<MutualPerson> = emptyList(),
)

data class GroupCallStartRequest(@SerializedName("call_type") val callType: String)

data class GroupCallStartResponse(
    @SerializedName("conference_id") val conferenceId: Int,
    @SerializedName("call_type") val callType: String,
    val rung: Int = 0,
    @SerializedName("not_rung") val notRung: Int = 0,
)

/** Timer choices for group disappearing messages (hours; null = off). */
val GROUP_DISAPPEAR_OPTIONS: List<Pair<String, Int?>> = listOf(
    "Off" to null,
    "1 hour" to 1,
    "8 hours" to 8,
    "24 hours" to 24,
    "7 days" to 24 * 7,
    "90 days" to 24 * 90,
)

fun formatDisappear(hours: Int?): String {
    if (hours == null || hours <= 0) return "Off"
    GROUP_DISAPPEAR_OPTIONS.firstOrNull { it.second == hours }?.let { return it.first }
    return if (hours % 24 == 0) "${hours / 24} days" else "$hours hours"
}

/** Accepts a bare code, a dilarion://join/ link or a dilarion:join: QR payload. */
fun normalizeInviteCode(input: String): String =
    input.trim().removePrefix("dilarion://join/").removePrefix("dilarion:join:")

// ─── Users ────────────────────────────────────────────────────────────────────

data class UserInfo(
    val username: String? = null,
    val registered: String? = null,
    @SerializedName("last_login") val lastLogin: String? = null,
    @SerializedName("is_active") val isActive: Boolean = true,
    @SerializedName("availability_status") val availabilityStatus: String? = null,
    @SerializedName("status_text") val statusText: String? = null,
    @SerializedName("has_profile_picture") val hasProfilePicture: Boolean = false,
    @SerializedName("full_name") val fullName: String? = null,
    @SerializedName("job_title") val jobTitle: String? = null,
    val bio: String? = null,
)

data class BioUpdateRequest(val bio: String?)
data class BioResponse(val bio: String? = null, @SerializedName("job_title") val jobTitle: String? = null)

// ─── Profile picture / availability ─────────────────────────────────────────

data class AvailabilityUpdateRequest(
    @SerializedName("availability_status") val availabilityStatus: String,
    @SerializedName("status_text") val statusText: String? = null,
)

// ─── Per-chat settings: archive / mute / lock / delete-for-me ───────────────
// Purely local to the caller — never visible to or affecting the other party.

data class ChatSettingsItem(
    @SerializedName("peer_username") val peerUsername: String? = null,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("is_archived") val isArchived: Boolean = false,
    @SerializedName("is_muted") val isMuted: Boolean = false,
    @SerializedName("muted_until") val mutedUntil: String? = null,
    @SerializedName("is_locked") val isLocked: Boolean = false,
    @SerializedName("deleted_before") val deletedBefore: String? = null,
)

data class ChatSettingsListResponse(
    val settings: List<ChatSettingsItem> = emptyList(),
)

data class ChatSettingsUpdateRequest(
    @SerializedName("peer_username") val peerUsername: String? = null,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("is_archived") val isArchived: Boolean? = null,
    @SerializedName("is_muted") val isMuted: Boolean? = null,
    @SerializedName("muted_until") val mutedUntil: String? = null,
    @SerializedName("is_locked") val isLocked: Boolean? = null,
)

data class ChatDeleteRequestBody(
    @SerializedName("peer_username") val peerUsername: String? = null,
    @SerializedName("group_id") val groupId: Int? = null,
)

data class UsersResponse(
    val users: List<UserInfo>,
    val count: Int = 0,
)

// ─── Master Token ─────────────────────────────────────────────────────────────

data class MasterTokenRequest(
    val mastertoken: String,
    @SerializedName("two_fa_password") val twoFaPassword: String? = null,
)

// ─── Master-token 2FA ───────────────────────────────────────────────────────
// A second, separate secret required to create/replace the master token, so a
// stolen session token alone can't silently reset it. Never used for decryption.

data class MasterToken2FAStatusResponse(
    val enabled: Boolean = false,
)

data class MasterTokenStatusResponse(
    val exists: Boolean = false,
    @SerializedName("twofa_enabled") val twofaEnabled: Boolean = false,
)

// ─── Phase 2: unified search ────────────────────────────────────────────────

data class SearchResponse(
    val query: String = "",
    val people: List<SearchPerson> = emptyList(),
    val groups: List<SearchGroup> = emptyList(),
    val files: List<SearchFile> = emptyList(),
)

data class SearchPerson(
    val username: String,
    @SerializedName("full_name") val fullName: String? = null,
    val department: String? = null,
    @SerializedName("availability_status") val availabilityStatus: String? = null,
)

data class SearchGroup(
    val id: Int,
    val name: String,
    val description: String? = null,
    @SerializedName("member_count") val memberCount: Int = 0,
)

data class SearchFile(
    @SerializedName("media_id") val mediaId: String,
    val filename: String,
    @SerializedName("media_type") val mediaType: String = "",
    @SerializedName("content_type") val contentType: String = "",
    @SerializedName("file_size") val fileSize: Long = 0,
    @SerializedName("group_id") val groupId: Int? = null,
)

// ─── Phase 2: notification settings ─────────────────────────────────────────

data class NotificationSettings(
    @SerializedName("mute_all_notifications") val muteAll: Boolean = false,
    @SerializedName("quiet_hours_enabled") val quietHoursEnabled: Boolean = false,
    @SerializedName("quiet_hours_start") val quietHoursStart: Int? = null,
    @SerializedName("quiet_hours_end") val quietHoursEnd: Int? = null,
    @SerializedName("quiet_hours_utc_offset") val quietHoursUtcOffset: Int = 0,
)

/** PUT body — only non-null fields are applied server-side. */
data class NotificationSettingsUpdate(
    @SerializedName("mute_all_notifications") val muteAll: Boolean? = null,
    @SerializedName("quiet_hours_enabled") val quietHoursEnabled: Boolean? = null,
    @SerializedName("quiet_hours_start") val quietHoursStart: Int? = null,
    @SerializedName("quiet_hours_end") val quietHoursEnd: Int? = null,
    @SerializedName("quiet_hours_utc_offset") val quietHoursUtcOffset: Int? = null,
)

data class MasterToken2FAEnableRequest(
    val mastertoken: String,
    @SerializedName("two_fa_password") val twoFaPassword: String,
)

data class MasterToken2FADisableRequest(
    @SerializedName("two_fa_password") val twoFaPassword: String,
)

/** Forgot the 2FA password: the account recovery code turns 2FA off. */
data class MasterToken2FARecoveryResetRequest(
    @SerializedName("recovery_code") val recoveryCode: String,
)

data class MasterToken2FARecoveryResetResponse(
    val enabled: Boolean = false,
    @SerializedName("recovery_code") val recoveryCode: String,
    val emailed: Boolean = false,
)

// ─── Account deletion requests ───────────────────────────────────────────────

data class AccountDeletionRequestCreate(
    val reason: String? = null,
)

data class AccountDeletionStatusResponse(
    val status: String? = null,
    @SerializedName("request_id") val requestId: Int? = null,
    @SerializedName("requested_at") val requestedAt: String? = null,
    @SerializedName("processed_at") val processedAt: String? = null,
)

// ─── Presence ─────────────────────────────────────────────────────────────────

data class WsMessage(
    val type: String = "",
    val sender: String? = null,
    val target: String? = null,
    val content: String? = null,
    @SerializedName("message_id")  val messageId: Int? = null,
    @SerializedName("group_id")    val groupId: Int? = null,
    val data: com.google.gson.JsonObject? = null,
    @SerializedName("command_type") val commandType: String? = null,
    /** Organizations of the recipient this event belongs to (sent to guests only). */
    @SerializedName("organization_ids") val organizationIds: List<Int>? = null,
    @SerializedName("command_id")   val commandId: Int? = null,
    val params: com.google.gson.JsonObject? = null,
    @SerializedName("is_typing")    val isTyping: Boolean? = null,
)

// ─── Calls ────────────────────────────────────────────────────────────────────

data class IceServerConfig(
    val urls: List<String> = emptyList(),
    val username: String? = null,
    val credential: String? = null,
)

data class IceServersResponse(
    @SerializedName("ice_servers") val iceServers: List<IceServerConfig> = emptyList(),
    val ttl: Int = 0,
)

data class CallInitiateRequest(
    @SerializedName("recipient_username") val recipientUsername: String,
    @SerializedName("call_type") val callType: String,
    @SerializedName("offer_sdp") val offerSdp: String? = null,
)

data class CallStatusResponse(
    @SerializedName("call_id") val callId: Int = 0,
    val status: String = "",
    @SerializedName("call_type") val callType: String? = null,
    @SerializedName("answer_sdp") val answerSdp: String? = null,
)

data class CallActionRequest(
    @SerializedName("call_id") val callId: Int,
    val action: String,
    @SerializedName("answer_sdp") val answerSdp: String? = null,
    val mastertoken: String? = null,
    /** Which device acted - on accept, the account's other devices stop ringing. */
    @SerializedName("device_id") val deviceId: String? = null,
    @SerializedName("device_name") val deviceName: String? = null,
)

data class CallResponse(
    @SerializedName("call_id") val callId: Int? = null,
    val status: String? = null,
    val timestamp: String? = null,
)

data class IceCandidateRequest(
    @SerializedName("call_id") val callId: Int,
    @SerializedName("recipient_username") val recipientUsername: String,
    val candidate: Map<String, @JvmSuppressWildcards Any>,
)

data class IncomingCallData(
    val callId: Int,
    val callerUsername: String,
    val callType: String,
    val offerSdp: String? = null,
)

// ─── Media ────────────────────────────────────────────────────────────────────

data class MediaItem(
    val id: Int = 0,
    @SerializedName("media_id") val mediaId: String = "",
    val filename: String = "",
    @SerializedName("media_type") val mediaType: String = "",
    @SerializedName("content_type") val contentType: String? = null,
    @SerializedName("file_size") val fileSize: Long = 0,
    val sender: String? = null,
    val recipient: String? = null,
    val timestamp: String? = null,
    @SerializedName("auto_delete") val autoDelete: Boolean = false,
    val downloaded: Boolean = false,
)

data class MediaInboxResponse(
    @SerializedName("media_files") val mediaFiles: List<MediaItem>? = null,
    val count: Int = 0,
)

data class MediaUploadResponse(
    @SerializedName("media_id") val mediaId: String? = null,
    val filename: String? = null,
    @SerializedName("media_type") val mediaType: String? = null,
    val message: String? = null,
)

// ─── Meetings (scheduled) ────────────────────────────────────────────────────
// A meeting is inert until someone joins — join_by_code hands back a
// conference_id + participants shaped exactly like an instant meeting's
// create+invite, so the client join path is identical either way.

data class MeetingSummary(
    val id: Int,
    val title: String? = null,
    @SerializedName("scheduled_at") val scheduledAt: String,
    @SerializedName("duration_minutes") val durationMinutes: Int = 60,
    val status: String,
    @SerializedName("join_code") val joinCode: String,
    @SerializedName("creator_username") val creatorUsername: String,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("waiting_room_enabled") val waitingRoomEnabled: Boolean = false,
)

data class MeetingsResponse(
    val meetings: List<MeetingSummary> = emptyList(),
)

data class MeetingCreateRequest(
    val title: String? = null,
    @SerializedName("scheduled_at") val scheduledAt: String,
    @SerializedName("duration_minutes") val durationMinutes: Int = 60,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("invitee_usernames") val inviteeUsernames: List<String>? = null,
    val recurrence: String? = null,
    @SerializedName("waiting_room_enabled") val waitingRoomEnabled: Boolean = false,
)

data class MeetingCreateResponse(
    @SerializedName("meeting_id") val meetingId: Int,
    @SerializedName("join_code") val joinCode: String,
    @SerializedName("scheduled_at") val scheduledAt: String,
)

data class MeetingJoinRequest(
    @SerializedName("join_code") val joinCode: String,
)

data class CalendarOccurrence(
    @SerializedName("meeting_id") val meetingId: Int,
    val title: String? = null,
    @SerializedName("occurrence_start") val occurrenceStart: String,
    @SerializedName("occurrence_end") val occurrenceEnd: String,
    @SerializedName("duration_minutes") val durationMinutes: Int = 60,
    val recurrence: String? = null,
    val status: String,
    @SerializedName("join_code") val joinCode: String,
    @SerializedName("creator_username") val creatorUsername: String,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("waiting_room_enabled") val waitingRoomEnabled: Boolean = false,
)

data class CalendarResponse(
    val occurrences: List<CalendarOccurrence> = emptyList(),
    val count: Int = 0,
    /** Tasks with a deadline in the range. */
    val tasks: List<CalendarTask> = emptyList(),
)

data class CalendarTask(
    @SerializedName("task_id") val taskId: Int = 0,
    val title: String = "",
    @SerializedName("due_at") val dueAt: String = "",
    val status: String = "open",
    val priority: String = "normal",
)

// ─── Whiteboard ──────────────────────────────────────────────────────────────
// Ephemeral for v1 — strokes relay live via the existing WS push pattern.
// Exactly one of username/groupId/conferenceId identifies the target.

data class WhiteboardStroke(
    val x0: Double, val y0: Double, val x1: Double, val y1: Double, // normalized 0..1
    val color: String,
    val width: Float,
)

data class WhiteboardStrokeRequest(
    val username: String? = null,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("conference_id") val conferenceId: Int? = null,
    val stroke: WhiteboardStroke,
)

data class WhiteboardClearRequest(
    val username: String? = null,
    @SerializedName("group_id") val groupId: Int? = null,
    @SerializedName("conference_id") val conferenceId: Int? = null,
)

data class WhiteboardOpenRequest(
    @SerializedName("conference_id") val conferenceId: Int,
)

data class MeetingJoinResponse(
    @SerializedName("conference_id") val conferenceId: Int,
    val status: String = "admitted", // "admitted" | "waiting"
    val participants: List<String> = emptyList(),
)

data class WaitingParticipant(
    @SerializedName("user_id") val userId: Int,
    val username: String,
)

data class WaitingRoomResponse(
    val waiting: List<WaitingParticipant> = emptyList(),
)

/** Room-access token for group video (gallery view). Room maps 1:1 onto the conference. */
data class LiveKitTokenResponse(
    val url: String,
    val token: String,
    val room: String,
    /** "call" | "group_call" | "meeting". Absent on servers that predate the column. */
    val kind: String? = null,
    @SerializedName("call_type") val callType: String? = null,
    @SerializedName("is_host") val isHost: Boolean = false,
)

// ─── Breakout rooms ────────────────────────────────────────────────────────────
// A breakout room is just another ConferenceSession (its own real LiveKit
// room), tagged back to the parent meeting via parent_conference_id.

data class BreakoutGroupInput(val name: String, val usernames: List<String>)

data class BreakoutStartRequest(val groups: List<BreakoutGroupInput>)

data class BreakoutRoomItem(
    @SerializedName("breakout_conference_id") val breakoutConferenceId: Int,
    val name: String? = null,
    val usernames: List<String> = emptyList(),
)

data class BreakoutRoomsResponse(
    val rooms: List<BreakoutRoomItem> = emptyList(),
    val count: Int = 0,
)

// ─── Call History ──────────────────────────────────────────────────────────────

data class CallHistoryItem(
    val id: Int = 0,
    @SerializedName("other_party_username") val otherPartyUsername: String? = null,
    @SerializedName("call_type")            val callType: String? = null,
    val status: String? = null,
    val duration: Int = 0,
    @SerializedName("started_at")           val startedAt: String? = null,
    @SerializedName("ended_at")             val endedAt: String? = null,
    @SerializedName("is_caller")            val isCaller: Boolean = false,
    /** Incoming call this account answered on a different device. */
    @SerializedName("answered_elsewhere")   val answeredElsewhere: Boolean = false,
    @SerializedName("answered_device_name") val answeredDeviceName: String? = null,
    @SerializedName("is_group")             val isGroup: Boolean = false,
    val participants: List<String> = emptyList(),
    @SerializedName("conference_id")        val conferenceId: Int? = null,
)

data class GroupRedialResponse(
    @SerializedName("conference_id") val conferenceId: Int = 0,
    @SerializedName("call_type") val callType: String = "voice",
    val participants: List<String> = emptyList(),
)

data class CallHistoryResponse(
    val calls: List<CallHistoryItem> = emptyList(),
    val count: Int = 0,
)

data class VoiceSpeechRequest(
    val text: String,
)

data class VoiceSpeechClip(
    val id: String,
    val text: String,
    @SerializedName("created_at") val createdAt: String = "",
)

data class VoiceSpeechList(
    val clips: List<VoiceSpeechClip> = emptyList(),
)

// ─── Live meeting transcript ─────────────────────────────────────────────────

data class CaptionSegment(
    @SerializedName("conference_id") val conferenceId: Int,
    val id: Int,
    @SerializedName("speaker_username") val speakerUsername: String,
    @SerializedName("speaker_name") val speakerName: String? = null,
    val text: String,
    @SerializedName("started_at") val startedAt: String? = null,
    @SerializedName("ended_at") val endedAt: String? = null,
)

data class CaptionLanguage(val code: String, val name: String)

data class CaptionsResponse(
    @SerializedName("conference_id") val conferenceId: Int = 0,
    val enabled: Boolean = false,
    /** "off" | "starting" | "running" */
    val status: String = "off",
    @SerializedName("started_by") val startedBy: String? = null,
    /** Spoken language code ("en", ...) or "auto". */
    val language: String? = null,
    val error: String? = null,
    val available: Boolean? = null,
    val segments: List<CaptionSegment>? = null,
    val languages: List<CaptionLanguage>? = null,
)

data class CaptionsStartRequest(val language: String? = null)

// ─── Reminders ────────────────────────────────────────────────────────────────

data class ReminderItem(
    val id: Int,
    val title: String,
    val note: String? = null,
    @SerializedName("remind_at") val remindAt: String,
    val recurrence: String? = null,
    val status: String = "scheduled",
    val source: String = "user",
    @SerializedName("snooze_count") val snoozeCount: Int = 0,
    @SerializedName("fired_at") val firedAt: String? = null,
)

data class ReminderListResponse(val reminders: List<ReminderItem> = emptyList())

data class ReminderCreateRequest(
    val title: String,
    @SerializedName("remind_at") val remindAt: String,
    val note: String? = null,
    val recurrence: String? = null,
)

data class ReminderSnoozeRequest(val minutes: Int)

// ─── AI page (conversations + agents) ────────────────────────────────────────

data class AiStep(
    val tool: String,
    val args: com.google.gson.JsonObject? = null,
    val why: String? = null,
    val status: String? = null,
    val error: String? = null,
)

data class AgentRun(
    val id: Int,
    val title: String? = null,
    val instruction: String = "",
    val status: String,
    @SerializedName("require_approval") val requireApproval: Boolean = false,
    val plan: List<AiStep> = emptyList(),
    val steps: List<AiStep> = emptyList(),
    val summary: String? = null,
    val error: String? = null,
    @SerializedName("created_at") val createdAt: String? = null,
)

data class AgentRunListResponse(val runs: List<AgentRun> = emptyList())

data class AgentStartRequest(
    val instruction: String,
    @SerializedName("require_approval") val requireApproval: Boolean = true,
)

data class AiChatMessage(
    val id: Int,
    val role: String,
    val content: String,
    @SerializedName("agent_run_id") val agentRunId: Int? = null,
    @SerializedName("created_at") val createdAt: String? = null,
)

data class AiConversation(
    val id: Int,
    val title: String = "New chat",
    @SerializedName("updated_at") val updatedAt: String? = null,
    val messages: List<AiChatMessage>? = null,
)

data class AiConversationListResponse(val conversations: List<AiConversation> = emptyList())
data class AiConversationCreateRequest(val title: String? = null)
data class AiSendRequest(val text: String)

data class AiSendResponse(
    @SerializedName("user_message") val userMessage: AiChatMessage,
    @SerializedName("assistant_message") val assistantMessage: AiChatMessage,
    @SerializedName("agent_run") val agentRun: AgentRun? = null,
    val title: String? = null,
)

data class AiToolOption(val id: String, val label: String)

data class AiPreferences(
    @SerializedName("auto_approve") val autoApprove: Boolean = false,
    @SerializedName("allow_from_others") val allowFromOthers: Boolean? = null,
    @SerializedName("disabled_tools") val disabledTools: List<String>? = null,
    val timezone: String? = null,
    val tools: List<AiToolOption>? = null,
)

/** Partial update: Gson leaves out null fields, so only what is set changes. */
data class AiPreferencesUpdate(
    @SerializedName("auto_approve") val autoApprove: Boolean? = null,
    @SerializedName("allow_from_others") val allowFromOthers: Boolean? = null,
    @SerializedName("disabled_tools") val disabledTools: List<String>? = null,
    val timezone: String? = null,
)
