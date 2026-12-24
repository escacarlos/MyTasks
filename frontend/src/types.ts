export type Board = { id: string; name: string; description?: string }
export type TaskList = { id: string; boardId: string; name: string; description?: string; order: number }
export type Card = {
  id: string
  listId: string
  title: string
  description?: string
  dueDate: string
  priority: number
  isCompleted: boolean
}
export type ChatMessage = { username: string; message: string; sentAt: string }
