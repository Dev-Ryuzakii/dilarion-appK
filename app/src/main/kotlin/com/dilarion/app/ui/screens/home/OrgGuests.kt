package com.dilarion.app.ui.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dilarion.app.data.api.ApiService
import com.dilarion.app.data.api.parseErrorDetail
import com.dilarion.app.data.model.GuestInvitePreview
import com.dilarion.app.data.model.OrgMembership
import com.dilarion.app.data.model.OrgRef
import com.dilarion.app.data.org.GuestInviteLinks
import com.dilarion.app.data.org.OrgContext
import com.dilarion.app.ui.components.MutualsRow
import com.dilarion.app.security.SessionManager
import com.dilarion.app.services.PresenceService
import com.dilarion.app.ui.theme.*
import com.dilarion.app.utils.toUserMessage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

// Cross-organization guests on Android: the organization switcher, unread
// counts for the other organizations, and accepting an invite link. Managing
// guests (invites, permissions) stays on desktop and the organization portal.

data class OrgSwitcherState(
    val orgs: List<OrgMembership> = emptyList(),
    val unread: Map<Int, Int> = emptyMap(),
)

sealed interface InviteDialogState {
    data object Closed : InviteDialogState
    data class Entering(val link: String = "", val error: String? = null, val busy: Boolean = false) : InviteDialogState
    data class Previewing(val token: String, val preview: GuestInvitePreview, val error: String? = null, val busy: Boolean = false,
                          /** For the faces of the people you know there. */ val authToken: String? = null) : InviteDialogState
    data class Joined(val org: OrgRef) : InviteDialogState
}

@HiltViewModel
class OrgGuestViewModel @Inject constructor(
    private val api: ApiService,
    private val session: SessionManager,
    private val presence: PresenceService,
) : ViewModel() {

    private val _state = MutableStateFlow(OrgSwitcherState())
    val state: StateFlow<OrgSwitcherState> = _state
    private val _invite = MutableStateFlow<InviteDialogState>(InviteDialogState.Closed)
    val invite: StateFlow<InviteDialogState> = _invite
    /** Group messages seen from other organizations since the screen opened. */
    private val groupUnread = mutableMapOf<Int, Int>()
    private var unreadJob: Job? = null

    init {
        refresh()
        viewModelScope.launch {
            presence.events.collect { e ->
                when (e.type) {
                    "org_membership_revoked", "org_membership_updated", "org_membership_suspended", "org_guest_joined" -> refresh()
                    "new_message", "new_group_message" -> {
                        val ids = e.organizationIds
                        if (ids.isNullOrEmpty() || _state.value.orgs.size < 2) return@collect
                        val onScreen = OrgContext.active.value ?: homeId()
                        if (onScreen != null && onScreen !in ids && e.type == "new_group_message") {
                            groupUnread[ids.first()] = (groupUnread[ids.first()] ?: 0) + 1
                        }
                        refreshUnread()
                    }
                }
            }
        }
    }

    private fun homeId(): Int? = _state.value.orgs.firstOrNull { it.role == "home" }?.id
    private suspend fun bearer(): String? = session.sessionToken.first()?.let { "Bearer $it" }

    fun refresh() {
        viewModelScope.launch {
            val b = bearer() ?: return@launch
            val orgs = runCatching { api.getMyOrganizations(b).body()?.organizations }.getOrNull() ?: return@launch
            _state.value = _state.value.copy(orgs = orgs)
            // The active guest organization is gone (revoked, expired, left): go home.
            val active = OrgContext.active.value
            if (active != null && orgs.none { it.id == active }) OrgContext.setActive(null)
            if (orgs.size > 1) refreshUnread()
        }
    }

    private fun refreshUnread() {
        unreadJob?.cancel()
        unreadJob = viewModelScope.launch {
            delay(800)
            val b = bearer() ?: return@launch
            val server = runCatching { api.getUnreadByOrganization(b).body()?.unread }.getOrNull() ?: return@launch
            val merged = server.mapKeys { it.key.toInt() }.toMutableMap()
            groupUnread.forEach { (k, v) -> merged[k] = (merged[k] ?: 0) + v }
            _state.value = _state.value.copy(unread = merged)
        }
    }

    fun switchTo(org: OrgMembership) {
        groupUnread.remove(org.id)
        OrgContext.setActive(if (org.role == "home") null else org.id)
        refreshUnread()
    }

    fun leave(org: OrgMembership, onError: (String) -> Unit) {
        viewModelScope.launch {
            val b = bearer() ?: return@launch
            val res = runCatching { api.leaveOrganization(b, org.id) }
            val r = res.getOrNull()
            if (r == null || !r.isSuccessful) {
                onError(r?.errorBody().parseErrorDetail(res.exceptionOrNull()?.toUserMessage("Couldn't leave the organization.") ?: "Couldn't leave the organization."))
                return@launch
            }
            if (OrgContext.active.value == org.id) OrgContext.setActive(null)
            refresh()
        }
    }

    // ── Invite dialog ──

    fun openInvite(prefill: String? = null) {
        _invite.value = InviteDialogState.Entering(link = prefill.orEmpty())
        if (!prefill.isNullOrBlank()) preview(prefill)
    }

    fun closeInvite() { _invite.value = InviteDialogState.Closed }

    fun preview(link: String) {
        val token = GuestInviteLinks.parse(link, allowBareToken = true)
        if (token == null) {
            _invite.value = InviteDialogState.Entering(link, "That is not a Dilarion organization invite link.")
            return
        }
        _invite.value = InviteDialogState.Entering(link, busy = true)
        viewModelScope.launch {
            val b = bearer() ?: return@launch
            val res = runCatching { api.previewGuestInvite(b, token) }
            val r = res.getOrNull()
            val body = r?.body()
            _invite.value = if (r != null && r.isSuccessful && body != null) {
                InviteDialogState.Previewing(token, body, authToken = b.removePrefix("Bearer "))
            } else {
                InviteDialogState.Entering(link, r?.errorBody().parseErrorDetail(
                    res.exceptionOrNull()?.toUserMessage("This invite link is invalid.") ?: "This invite link is invalid."))
            }
        }
    }

    fun accept() {
        val cur = _invite.value as? InviteDialogState.Previewing ?: return
        _invite.value = cur.copy(busy = true, error = null)
        viewModelScope.launch {
            val b = bearer() ?: return@launch
            val res = runCatching { api.acceptGuestInvite(b, cur.token) }
            val r = res.getOrNull()
            val body = r?.body()
            if (r != null && r.isSuccessful && body != null) {
                _invite.value = InviteDialogState.Joined(body.organization)
                refresh()
            } else {
                _invite.value = cur.copy(busy = false, error = r?.errorBody().parseErrorDetail(
                    res.exceptionOrNull()?.toUserMessage("Couldn't accept the invite.") ?: "Couldn't accept the invite."))
            }
        }
    }

    fun decline() {
        val cur = _invite.value as? InviteDialogState.Previewing ?: return
        _invite.value = InviteDialogState.Closed
        viewModelScope.launch {
            val b = bearer() ?: return@launch
            runCatching { api.declineGuestInvite(b, cur.token) }
        }
    }
}

/** The organization row under the profile header: which organization is on screen, and a menu to switch. */
@Composable
fun OrgSwitcherRow(
    state: OrgSwitcherState,
    activeOrgId: Int?,
    onSwitch: (OrgMembership) -> Unit,
    onJoin: () -> Unit,
    onLeave: (OrgMembership) -> Unit,
) {
    if (state.orgs.size < 2) return
    val current = state.orgs.firstOrNull { it.id == activeOrgId } ?: state.orgs.firstOrNull { it.role == "home" } ?: state.orgs.first()
    val otherUnread = state.unread.filterKeys { it != current.id }.values.sum()
    var open by remember { mutableStateOf(false) }
    var confirmLeave by remember { mutableStateOf<OrgMembership?>(null) }
    Box(Modifier.padding(horizontal = 16.dp).padding(bottom = 10.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(InputGrey)
                .clickable { open = true }
                .padding(horizontal = 14.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Default.Business, null, tint = TextSecondary, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(current.name ?: "Organization", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = TextPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(if (current.role == "guest") "You are a guest here" else "Your organization", fontSize = 12.sp, color = TextSecondary)
            }
            if (otherUnread > 0) {
                Badge(containerColor = DilarionRed, contentColor = SurfaceWhite) { Text(if (otherUnread > 99) "99+" else "$otherUnread", fontSize = 10.sp) }
                Spacer(Modifier.width(6.dp))
            }
            Icon(Icons.Default.ExpandMore, "Switch organization", tint = TextSecondary)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            state.orgs.forEach { o ->
                val n = state.unread[o.id] ?: 0
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(o.name ?: "Organization", fontWeight = if (o.id == current.id) FontWeight.SemiBold else FontWeight.Normal)
                            Text(if (o.role == "guest") "Guest" else "Home", fontSize = 12.sp, color = TextSecondary)
                        }
                    },
                    leadingIcon = { if (o.id == current.id) Icon(Icons.Default.Check, null, tint = DilarionRed) else Spacer(Modifier.size(24.dp)) },
                    trailingIcon = {
                        if (n > 0 && o.id != current.id) Badge(containerColor = DilarionRed, contentColor = SurfaceWhite) { Text("$n", fontSize = 10.sp) }
                    },
                    onClick = { open = false; if (o.id != current.id) onSwitch(o) },
                )
            }
            HorizontalDivider()
            DropdownMenuItem(text = { Text("Join with an invite link") }, onClick = { open = false; onJoin() })
            if (current.role == "guest") {
                DropdownMenuItem(
                    text = { Text("Leave ${current.name ?: "this organization"}", color = DilarionRed) },
                    onClick = { open = false; confirmLeave = current },
                )
            }
        }
    }
    confirmLeave?.let { o ->
        AlertDialog(
            onDismissRequest = { confirmLeave = null },
            title = { Text("Leave ${o.name ?: "organization"}?") },
            text = { Text("You lose access to its people, groups and files. You can only come back with a new invite.") },
            confirmButton = { TextButton(onClick = { confirmLeave = null; onLeave(o) }) { Text("Leave", color = DilarionRed) } },
            dismissButton = { TextButton(onClick = { confirmLeave = null }) { Text("Cancel") } },
        )
    }
}

/** Paste an invite link, see what the organization offers, accept or decline. */
@Composable
fun GuestInviteDialog(
    state: InviteDialogState,
    onPreview: (String) -> Unit,
    onAccept: () -> Unit,
    onDecline: () -> Unit,
    onClose: () -> Unit,
    onSwitchTo: (OrgRef) -> Unit,
) {
    when (state) {
        InviteDialogState.Closed -> Unit
        is InviteDialogState.Entering -> {
            var link by remember(state.link) { mutableStateOf(state.link) }
            AlertDialog(
                onDismissRequest = onClose,
                title = { Text("Join an organization") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Paste the invite link another organization sent you. You join as a guest and keep your own organization.", fontSize = 14.sp, color = TextSecondary)
                        OutlinedTextField(value = link, onValueChange = { link = it }, singleLine = true, placeholder = { Text("https://web-dilarion.eibstratoc.com/guest-invite/…") }, modifier = Modifier.fillMaxWidth())
                        state.error?.let { Text(it, color = DilarionRed, fontSize = 13.sp) }
                    }
                },
                confirmButton = { TextButton(enabled = !state.busy && link.isNotBlank(), onClick = { onPreview(link) }) { Text(if (state.busy) "Checking…" else "Continue") } },
                dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
            )
        }
        is InviteDialogState.Previewing -> {
            val p = state.preview
            val s = p.summary
            val can = buildList {
                add(when (s.directory) { "everyone" -> "See everyone in the organization"; "none" -> "See only people you share a group with"; else -> "See some of its people" })
                if (s.dm) add("Send direct messages")
                if (s.calls) add("Make calls")
                if (s.groups.isNotEmpty()) add("Join ${s.groups.joinToString(", ")}")
                if (s.drive != "none") add(if (s.drive == "member") "Use its Drive" else "Open files shared with you")
            }
            AlertDialog(
                onDismissRequest = onClose,
                title = { Text("Join ${p.organization.name ?: "this organization"} as a guest?") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        p.memberCount?.let { Text("$it member${if (it == 1) "" else "s"}", fontSize = 13.sp, color = TextSecondary) }
                        MutualsRow(p.mutuals, p.mutualCount, state.authToken)
                        p.label?.let { Text(it, fontWeight = FontWeight.SemiBold) }
                        Text("You will be able to:", fontSize = 14.sp, color = TextSecondary)
                        can.forEach { Text("• $it", fontSize = 14.sp) }
                        s.membershipDays?.let { Text("Access lasts $it days.", fontSize = 13.sp, color = TextSecondary) }
                        Text("Its admins can change or end your access at any time. Your own organization can see that you joined.", fontSize = 12.sp, color = TextMuted)
                        when {
                            p.alreadyMember -> Text("You are already a guest here.", color = DilarionRed, fontSize = 13.sp)
                            p.blockedReason != null -> Text(p.blockedReason, color = DilarionRed, fontSize = 13.sp)
                        }
                        state.error?.let { Text(it, color = DilarionRed, fontSize = 13.sp) }
                    }
                },
                confirmButton = {
                    TextButton(enabled = !state.busy && !p.alreadyMember && p.blockedReason == null, onClick = onAccept) { Text(if (state.busy) "Joining…" else "Join") }
                },
                dismissButton = { TextButton(onClick = onDecline) { Text("Decline") } },
            )
        }
        is InviteDialogState.Joined -> AlertDialog(
            onDismissRequest = onClose,
            title = { Text("You joined ${state.org.name ?: "the organization"}") },
            text = { Text("Switch to it now? You can switch back any time from the organization menu on the home screen.") },
            confirmButton = { TextButton(onClick = { onSwitchTo(state.org); onClose() }) { Text("Switch") } },
            dismissButton = { TextButton(onClick = onClose) { Text("Later") } },
        )
    }
}
