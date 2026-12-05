package com.dilarion.app.ui.screens.tasks

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.dilarion.app.data.api.ApiService
import com.dilarion.app.data.api.parseErrorDetail
import com.dilarion.app.data.model.Group
import com.dilarion.app.data.model.TaskAssigneesAddRequest
import com.dilarion.app.data.model.TaskBreakoutGroupCreate
import com.dilarion.app.data.model.TaskCreateRequest
import com.dilarion.app.data.model.TaskGroupReportSubmitRequest
import com.dilarion.app.data.model.TaskItem
import com.dilarion.app.data.model.TaskStatusUpdateRequest
import com.dilarion.app.data.model.UserInfo
import com.dilarion.app.security.SessionManager
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import javax.inject.Inject
import com.dilarion.app.utils.toUserMessage

enum class TaskStatusFilter { ALL, OPEN, IN_PROGRESS, COMPLETED, CANCELLED }

data class TasksUiState(
    val tasks: List<TaskItem> = emptyList(),
    val loading: Boolean = true,
    val error: String? = null,
    val filter: TaskStatusFilter = TaskStatusFilter.ALL,
    val selectedTaskId: Int? = null,
    val showCreate: Boolean = false,
    val users: List<UserInfo> = emptyList(),
    val groups: List<Group> = emptyList(),
    val currentUsername: String = "",
    val busy: Boolean = false,
    val createError: String? = null,
    // Set once a report .docx is downloaded into cacheDir; the screen hands
    // it to the share sheet and calls consumeExportedReport().
    val exportedReport: File? = null,
)

@HiltViewModel
class TasksViewModel @Inject constructor(
    private val apiService: ApiService,
    private val sessionManager: SessionManager,
    @ApplicationContext private val context: Context,
) : ViewModel() {

    private val _uiState = MutableStateFlow(TasksUiState())
    val uiState: StateFlow<TasksUiState> = _uiState

    init {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(currentUsername = sessionManager.username.first() ?: "")
        }
        loadTasks()
    }

    private suspend fun bearer(): String? {
        val token = sessionManager.sessionToken.first() ?: return null
        return "Bearer $token"
    }

    fun loadTasks() {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(loading = true, error = null)
            runCatching { apiService.listTasks(bearer) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) {
                        _uiState.value = _uiState.value.copy(loading = false, tasks = resp.body()?.tasks ?: emptyList())
                    } else {
                        _uiState.value = _uiState.value.copy(loading = false, error = "Failed to load tasks")
                    }
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(loading = false, error = e.toUserMessage("Couldn't load tasks. Check your connection and try again.")) }
        }
    }

    fun setFilter(filter: TaskStatusFilter) { _uiState.value = _uiState.value.copy(filter = filter) }

    fun selectTask(taskId: Int?) { _uiState.value = _uiState.value.copy(selectedTaskId = taskId) }

    fun openCreate() {
        _uiState.value = _uiState.value.copy(showCreate = true, createError = null)
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            val me = _uiState.value.currentUsername
            runCatching { apiService.getUsers(bearer) }
                .onSuccess { resp -> if (resp.isSuccessful) _uiState.value = _uiState.value.copy(users = resp.body()?.filter { it.username != me } ?: emptyList()) }
            runCatching { apiService.getMyGroups(bearer) }
                .onSuccess { resp -> if (resp.isSuccessful) _uiState.value = _uiState.value.copy(groups = resp.body() ?: emptyList()) }
        }
    }

    fun closeCreate() { _uiState.value = _uiState.value.copy(showCreate = false, createError = null) }

    fun createTask(
        title: String,
        description: String?,
        groupId: Int?,
        isBreakout: Boolean,
        assigneeUsernames: List<String>,
        breakoutGroups: List<TaskBreakoutGroupCreate>,
        recurrence: String?,
        due: java.time.LocalDateTime? = null,
        priority: String = "normal",
    ) {
        if (title.isBlank()) return
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, createError = null)
            val req = TaskCreateRequest(
                title = title.trim(),
                description = description?.trim()?.ifBlank { null },
                groupId = groupId,
                assigneeUsernames = if (!isBreakout) assigneeUsernames else emptyList(),
                isBreakout = isBreakout,
                breakoutGroups = if (isBreakout) breakoutGroups.filter { it.usernames.isNotEmpty() } else null,
                recurrence = recurrence,
                dueAt = due?.let(::localToServerTime),
                priority = priority,
            )
            runCatching { apiService.createTask(bearer, req) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) {
                        val skipped = resp.body()?.skippedAssignees ?: emptyList()
                        if (skipped.isNotEmpty()) {
                            // Created, but some people couldn't be assigned — keep the
                            // dialog open and say why, so it isn't missed.
                            _uiState.value = _uiState.value.copy(
                                busy = false,
                                createError = "Task created, but couldn't assign: " +
                                    skipped.joinToString("; ") { "${it.username} (${it.reason})" },
                            )
                            loadTasks()
                        } else {
                            _uiState.value = _uiState.value.copy(busy = false, showCreate = false)
                            loadTasks()
                        }
                    } else {
                        _uiState.value = _uiState.value.copy(busy = false, createError = resp.errorBody().parseErrorDetail("Failed to create task"))
                    }
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(busy = false, createError = e.toUserMessage("Couldn't create that task. Please try again.")) }
        }
    }

    /** Add more people to an existing task. For a breakout task, groupName picks
     *  the sub-team (null = first). Surfaces any skipped usernames in `error`. */
    fun addAssignees(taskId: Int, usernames: List<String>, groupName: String?) {
        if (usernames.isEmpty()) return
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, error = null)
            runCatching { apiService.addTaskAssignees(bearer, taskId, TaskAssigneesAddRequest(usernames, groupName)) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) {
                        val skipped = resp.body()?.skippedAssignees ?: emptyList()
                        if (skipped.isNotEmpty()) {
                            _uiState.value = _uiState.value.copy(error = "Couldn't add: " +
                                skipped.joinToString("; ") { "${it.username} (${it.reason})" })
                        }
                        loadTasks()
                    } else {
                        _uiState.value = _uiState.value.copy(error = resp.errorBody().parseErrorDetail("Couldn't add those people. Please try again."))
                    }
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(error = e.toUserMessage("Couldn't add those people. Please try again.")) }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    /** Edit title, description, deadline and priority. */
    fun updateTask(taskId: Int, title: String, description: String, due: java.time.LocalDateTime?, priority: String, onDone: () -> Unit) {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, error = null)
            val req = com.dilarion.app.data.model.TaskUpdateRequest(
                title = title.trim(), description = description.trim(),
                dueAt = due?.let(::localToServerTime), clearDueAt = due == null, priority = priority,
            )
            runCatching { apiService.updateTask(bearer, taskId, req) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) { loadTasks(); onDone() }
                    else _uiState.value = _uiState.value.copy(error = resp.errorBody().parseErrorDetail("Couldn't save the task. Please try again."))
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(error = e.toUserMessage("Couldn't save the task. Please try again.")) }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    /** Take someone off a task. */
    fun removeAssignee(taskId: Int, username: String) {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, error = null)
            runCatching { apiService.removeTaskAssignee(bearer, taskId, username) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) loadTasks()
                    else _uiState.value = _uiState.value.copy(error = resp.errorBody().parseErrorDetail("Couldn't remove that person. Please try again."))
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(error = e.toUserMessage("Couldn't remove that person. Please try again.")) }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    /** Ensure the user/group lists are loaded (for the add-people picker when the
     *  create dialog hasn't populated them this session). */
    fun ensureDirectoryLoaded() {
        if (_uiState.value.users.isNotEmpty()) return
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            val me = _uiState.value.currentUsername
            runCatching { apiService.getUsers(bearer) }
                .onSuccess { resp -> if (resp.isSuccessful) _uiState.value = _uiState.value.copy(users = resp.body()?.filter { it.username != me } ?: emptyList()) }
        }
    }

    fun updateTaskStatus(taskId: Int, status: String) {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            runCatching { apiService.updateTaskStatus(bearer, taskId, TaskStatusUpdateRequest(status)) }
                .onSuccess { resp -> if (resp.isSuccessful) loadTasks() }
        }
    }

    fun updateMyStatus(taskId: Int, status: String) {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            runCatching { apiService.updateMyTaskStatus(bearer, taskId, TaskStatusUpdateRequest(status)) }
                .onSuccess { resp -> if (resp.isSuccessful) loadTasks() }
        }
    }

    fun submitBreakoutReport(taskId: Int, groupId: Int, text: String) {
        if (text.isBlank()) return
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true)
            runCatching { apiService.submitBreakoutReport(bearer, taskId, groupId, TaskGroupReportSubmitRequest(text.trim())) }
                .onSuccess { resp -> if (resp.isSuccessful) loadTasks() }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    /** The current user submits their OWN report for the breakout team they're on. */
    fun submitMyReport(taskId: Int, text: String) {
        if (text.isBlank()) return
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, error = null)
            runCatching { apiService.submitMyReport(bearer, taskId, TaskGroupReportSubmitRequest(text.trim())) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) loadTasks()
                    else _uiState.value = _uiState.value.copy(error = resp.errorBody().parseErrorDetail("Couldn't submit your report. Please try again."))
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(error = e.toUserMessage("Couldn't submit your report. Please try again.")) }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    /** Delete a task (creator/admin/group-admin). Closes the detail on success. */
    fun deleteTask(taskId: Int) {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, error = null)
            runCatching { apiService.deleteTask(bearer, taskId) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) {
                        _uiState.value = _uiState.value.copy(selectedTaskId = null)
                        loadTasks()
                    } else {
                        _uiState.value = _uiState.value.copy(error = resp.errorBody().parseErrorDetail("Couldn't delete that task. Please try again."))
                    }
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(error = e.toUserMessage("Couldn't delete that task. Please try again.")) }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    fun compileTask(taskId: Int) {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, error = null)
            runCatching { apiService.compileTask(bearer, taskId) }
                .onSuccess { resp ->
                    if (resp.isSuccessful) loadTasks()
                    else _uiState.value = _uiState.value.copy(error = resp.errorBody().parseErrorDetail("Couldn't compile the report. Please try again."))
                }
                .onFailure { e -> _uiState.value = _uiState.value.copy(error = e.toUserMessage("Couldn't compile the report. Please try again.")) }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    fun exportReport(task: TaskItem) {
        viewModelScope.launch {
            val bearer = bearer() ?: return@launch
            _uiState.value = _uiState.value.copy(busy = true, error = null)
            runCatching {
                val resp = apiService.downloadTaskReportDocx(bearer, task.taskId)
                if (!resp.isSuccessful) error(resp.errorBody().parseErrorDetail("Failed to export report"))
                val bytes = resp.body()?.bytes() ?: error("Empty report")
                val safeTitle = task.title.replace(Regex("[^A-Za-z0-9._-]+"), "_").trim('_').take(60).ifBlank { "report" }
                withContext(Dispatchers.IO) {
                    File(context.cacheDir, "${safeTitle}_report.docx").apply { writeBytes(bytes) }
                }
            }
                .onSuccess { f -> _uiState.value = _uiState.value.copy(exportedReport = f) }
                .onFailure { e -> _uiState.value = _uiState.value.copy(error = e.toUserMessage("Couldn't export the report. Please try again.")) }
            _uiState.value = _uiState.value.copy(busy = false)
        }
    }

    fun consumeExportedReport() { _uiState.value = _uiState.value.copy(exportedReport = null) }

    fun clearError() { _uiState.value = _uiState.value.copy(error = null) }
}
