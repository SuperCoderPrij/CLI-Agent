import {
    upsertFilesTool,
    deleteFilesTool,
    readFilesTool,
    listFilesTool,
    searchFilesTool
} from "./files.tool.js"
import { executeCommandTool } from "./commands.tool.js"

export const availableTools = [
    upsertFilesTool,
    deleteFilesTool,
    readFilesTool,
    listFilesTool,
    searchFilesTool,
    executeCommandTool
]

export {
    upsertFilesTool,
    deleteFilesTool,
    readFilesTool,
    listFilesTool,
    searchFilesTool,
    executeCommandTool
}
