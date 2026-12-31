import { tool } from "langchain"
import * as z from "zod"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { resolveWorkspacePath, WORKSPACE_DIR } from "../../utils/workspace.utils.js"

const execFileAsync = promisify(execFile)
const ALLOWED_EXECUTABLES = new Set(["git", "node", "npm", "npx", "python", "python3"])

export function isAllowedExecutable(executable) {
    const executableName = executable.split(/[\\/]/).pop()?.toLowerCase()
    return Boolean(executableName && ALLOWED_EXECUTABLES.has(executableName))
}

export const executeCommandTool = tool(
    async function ({ executable, args, cwd }) {
        const executableName = executable.split(/[\\/]/).pop()?.toLowerCase()
        if (!isAllowedExecutable(executable)) {
            throw new Error(`Execution denied: "${executableName}" is not an allowed executable`)
        }
        const blockedArguments = new Set(["-c", "--call", "-e", "--eval", "-p", "--print"])
        if ((args || []).some(argument => blockedArguments.has(argument.trim().toLowerCase()))) {
            throw new Error("Execution denied: inline code and shell-expression arguments are not allowed")
        }
        const safeCwd = await resolveWorkspacePath(cwd || WORKSPACE_DIR)
        const result = await execFileAsync(executable, args || [], {
            cwd: safeCwd,
            timeout: 120000,
            maxBuffer: 1024 * 1024,
            windowsHide: true
        })
        return JSON.stringify({
            stdout: result.stdout.slice(0, 12000),
            stderr: result.stderr.slice(0, 12000)
        })
    },
    {
        name: "executeCommand",
        description: "Run a single executable with arguments inside the workspace. Shell operators are not supported.",
        schema: z.object({
            executable: z.string().min(1).describe("Executable name or absolute path."),
            args: z.array(z.string()).optional().describe("Arguments passed to the executable."),
            cwd: z.string().optional().describe("Workspace-relative or absolute working directory.")
        })
    }
)
