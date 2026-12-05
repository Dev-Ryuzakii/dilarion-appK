package com.dilarion.app.ui.screens.tasks

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dilarion.app.ui.theme.TextSecondary
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Task priorities, most urgent first: server value, label, colour. */
val TASK_PRIORITIES = listOf(
    Triple("urgent", "Urgent", Color(0xFFD83428)),
    Triple("high", "High", Color(0xFFEA7A1A)),
    Triple("normal", "Normal", Color(0xFF2563EB)),
    Triple("low", "Low", Color(0xFF6B7280)),
)

fun priorityOf(value: String?): Triple<String, String, Color> =
    TASK_PRIORITIES.firstOrNull { it.first == (value ?: "normal") } ?: TASK_PRIORITIES[2]

/** A server timestamp ("…Z", an offset, or naive UTC) in the device's zone. */
fun serverTimeToLocal(raw: String?): LocalDateTime? {
    if (raw.isNullOrBlank()) return null
    return runCatching {
        val instant = if (raw.endsWith("Z") || Regex("[+-]\\d\\d:\\d\\d$").containsMatchIn(raw)) {
            java.time.OffsetDateTime.parse(raw).toInstant()
        } else {
            LocalDateTime.parse(raw).atZone(ZoneId.of("UTC")).toInstant()
        }
        LocalDateTime.ofInstant(instant, ZoneId.systemDefault())
    }.getOrNull()
}

/** A local date-time as the UTC ISO string the server stores. */
fun localToServerTime(at: LocalDateTime): String = at.atZone(ZoneId.systemDefault()).toInstant().toString()

@Composable
fun PriorityPicker(value: String, onChange: (String) -> Unit) {
    Column {
        Text("Priority", style = MaterialTheme.typography.labelMedium, color = TextSecondary)
        Row(modifier = Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TASK_PRIORITIES.forEach { (v, label, color) ->
                FilterChip(
                    selected = value == v,
                    onClick = { onChange(v) },
                    label = { Text(label, fontSize = 11.sp) },
                    colors = FilterChipDefaults.filterChipColors(selectedContainerColor = color.copy(alpha = 0.15f), selectedLabelColor = color),
                )
            }
        }
    }
}

/** Deadline: a date button, a time button, and Clear. Null = no deadline. */
@Composable
fun DeadlinePicker(value: LocalDateTime?, onChange: (LocalDateTime?) -> Unit) {
    val context = LocalContext.current
    val shown = value ?: LocalDateTime.of(LocalDate.now().plusDays(1), LocalTime.of(17, 0))
    Column {
        Text("Deadline", style = MaterialTheme.typography.labelMedium, color = TextSecondary)
        Row(modifier = Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedButton(onClick = {
                DatePickerDialog(context, { _, y, m, d -> onChange(LocalDateTime.of(LocalDate.of(y, m + 1, d), shown.toLocalTime())) },
                    shown.year, shown.monthValue - 1, shown.dayOfMonth).show()
            }, contentPadding = PaddingValues(horizontal = 10.dp)) {
                Text(if (value == null) "Pick date" else value.format(DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault())), fontSize = 12.sp)
            }
            OutlinedButton(onClick = {
                TimePickerDialog(context, { _, h, min -> onChange(LocalDateTime.of(shown.toLocalDate(), LocalTime.of(h, min))) },
                    shown.hour, shown.minute, android.text.format.DateFormat.is24HourFormat(context)).show()
            }, enabled = value != null, contentPadding = PaddingValues(horizontal = 10.dp)) {
                Text(value?.format(DateTimeFormatter.ofPattern("h:mm a", Locale.getDefault())) ?: "Time", fontSize = 12.sp)
            }
            if (value != null) TextButton(onClick = { onChange(null) }) { Text("Clear", fontSize = 12.sp) }
        }
    }
}

/** A search box over a list of usernames, as toggle chips. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UserSearchChips(usernames: List<String>, selected: Set<String>, onToggle: (String) -> Unit, placeholder: String = "Search people") {
    var query by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf("") }
    val q = query.trim().lowercase()
    val matches = usernames.filter { q.isEmpty() || it.lowercase().contains(q) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (selected.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                selected.forEach { u -> InputChip(selected = true, onClick = { onToggle(u) }, label = { Text("$u ✕", fontSize = 10.sp) }) }
            }
        }
        OutlinedTextField(value = query, onValueChange = { query = it }, singleLine = true, placeholder = { Text(placeholder) }, modifier = Modifier.fillMaxWidth())
        if (matches.isEmpty()) {
            Text(if (usernames.isEmpty()) "No one to add." else "No match for \"${query.trim()}\"", fontSize = 11.sp, color = TextSecondary)
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                matches.take(60).forEach { u ->
                    FilterChip(selected = u in selected, onClick = { onToggle(u) }, label = { Text(u, fontSize = 10.sp) })
                }
            }
            if (matches.size > 60) Text("Showing 60 of ${matches.size}. Type to narrow it down.", fontSize = 10.sp, color = TextSecondary)
        }
    }
}

/** Edit a task: title, description, deadline, priority, and who is on it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun EditTaskDialog(
    task: com.dilarion.app.data.model.TaskItem,
    busy: Boolean,
    onSave: (title: String, description: String, due: LocalDateTime?, priority: String) -> Unit,
    onRemovePerson: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var title by androidx.compose.runtime.remember(task.taskId) { androidx.compose.runtime.mutableStateOf(task.title) }
    var description by androidx.compose.runtime.remember(task.taskId) { androidx.compose.runtime.mutableStateOf(task.description ?: "") }
    var due by androidx.compose.runtime.remember(task.taskId) { androidx.compose.runtime.mutableStateOf(serverTimeToLocal(task.dueAt)) }
    var priority by androidx.compose.runtime.remember(task.taskId) { androidx.compose.runtime.mutableStateOf(task.priority ?: "normal") }
    var confirmRemove by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<String?>(null) }
    val people = if (task.isBreakout) task.breakoutGroups.flatMap { it.memberUsernames }.distinct() else task.assignees.map { it.username }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit task") },
        text = {
            androidx.compose.foundation.lazy.LazyColumn(modifier = Modifier.heightIn(max = 480.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth()) }
                item { OutlinedTextField(value = description, onValueChange = { description = it }, label = { Text("Description") }, minLines = 2, modifier = Modifier.fillMaxWidth()) }
                item { DeadlinePicker(due) { due = it } }
                item { PriorityPicker(priority) { priority = it } }
                item {
                    Text("People on this task", style = MaterialTheme.typography.labelMedium, color = TextSecondary)
                    if (people.isEmpty()) Text("Nobody yet.", fontSize = 12.sp, color = TextSecondary)
                    FlowRow(modifier = Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        people.forEach { u ->
                            InputChip(selected = false, onClick = { confirmRemove = u }, enabled = !busy, label = { Text("$u ✕", fontSize = 11.sp) })
                        }
                    }
                    Text("Tap a name to remove that person.", fontSize = 10.sp, color = TextSecondary)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(title, description, due, priority) }, enabled = !busy && title.isNotBlank()) { Text(if (busy) "Saving…" else "Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
    confirmRemove?.let { u ->
        AlertDialog(
            onDismissRequest = { confirmRemove = null },
            title = { Text("Remove $u?") },
            text = { Text("$u is taken off \"${task.title}\". Their report for this task is removed too.") },
            confirmButton = { TextButton(onClick = { confirmRemove = null; onRemovePerson(u) }) { Text("Remove", color = com.dilarion.app.ui.theme.DilarionRed) } },
            dismissButton = { TextButton(onClick = { confirmRemove = null }) { Text("Cancel") } },
        )
    }
}
