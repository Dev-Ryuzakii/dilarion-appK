package com.dilarion.app.data.model

import com.google.gson.annotations.SerializedName

// Cross-organization guest membership (server: org_guests.py).

data class OrgMembership(
    val id: Int = 0,
    val name: String? = null,
    /** "home" or "guest". */
    val role: String = "home",
    @SerializedName("membership_id") val membershipId: Int? = null,
    @SerializedName("expires_at") val expiresAt: String? = null,
)

data class MyOrganizationsResponse(
    val organizations: List<OrgMembership> = emptyList(),
)

data class OrgUnreadResponse(
    val unread: Map<String, Int> = emptyMap(),
)

data class OrgRef(val id: Int = 0, val name: String? = null)

data class GuestInviteSummary(
    val directory: String = "everyone",
    val dm: Boolean = false,
    val calls: Boolean = false,
    val groups: List<String> = emptyList(),
    val drive: String = "none",
    @SerializedName("membership_days") val membershipDays: Int? = null,
)

data class GuestInvitePreview(
    val organization: OrgRef = OrgRef(),
    val label: String? = null,
    @SerializedName("already_member") val alreadyMember: Boolean = false,
    @SerializedName("blocked_reason") val blockedReason: String? = null,
    val summary: GuestInviteSummary = GuestInviteSummary(),
    /** Newer servers: the organization's size and the people you know there. */
    @SerializedName("member_count") val memberCount: Int? = null,
    @SerializedName("mutual_count") val mutualCount: Int = 0,
    val mutuals: List<MutualPerson> = emptyList(),
)

/** Someone you know in a group or organization you're invited to. */
data class MutualPerson(
    val id: Int = 0,
    val username: String = "",
    val name: String = "",
    @SerializedName("has_profile_picture") val hasProfilePicture: Boolean = false,
)

data class GuestInviteAccepted(val organization: OrgRef = OrgRef())
