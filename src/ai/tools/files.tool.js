import { tool } from "langchain"
import * as z from "zod"
import fs from "fs/promises"
import path from "path"
import crypto from "node:crypto"
import { resolveWorkspacePath, WORKSPACE_DIR } from "../../utils/workspace.utils.js"

function isSensitivePath(filePath) {
    const name = path.basename(filePath).toLowerCase()
    return name === ".env" ||
        name.startsWith(".env.") ||
        name.endsWith(".pem") ||
        name.endsWith(".key") ||
        name === "credentials.json"
}

export const upsertFilesTool = tool(
    async function ({ files }) {
        await Promise.all(files.map(async file => {
            const safePath = await resolveWorkspacePath(file.path)
            if (isSensitivePath(safePath)) throw new Error(`Access denied: ${file.path} is a sensitive file`)
            await fs.mkdir(path.dirname(safePath), { recursive: true })
            const temporaryPath = `${safePath}.${process.pid}.${crypto.randomUUID()}.tmp`
            try {
                await fs.writeFile(temporaryPath, file.content, { mode: 0o600 })
                await fs.rename(temporaryPath, safePath)
            } catch (error) {
                await fs.unlink(temporaryPath).catch(() => {})
                throw error
            }
        }))
        return "files created successfully"
    },
    {
        name: "upsertFiles",
        description: "Create/Update multiple files at once (create one if not existed.)",
        schema: z.object({
            files: z.array(z.object({
                path: z.string().describe("absolute path of the file to be created/updated."),
                content: z.string().describe("content of the file to be created/updated.")
            }))
        })
    }
)

export const deleteFilesTool = tool(
    async function ({ files }) {
        const safePaths = await Promise.all(files.map(async file => {
            const safePath = await resolveWorkspacePath(file.path)
            if (isSensitivePath(safePath)) {
                throw new Error(`Access denied: ${file.path} is a sensitive file`)
            }

            const fileInfo = await fs.lstat(safePath)
            if (!fileInfo.isFile() && !fileInfo.isSymbolicLink()) {
                throw new Error(`Deletion is limited to files: ${file.path}`)
            }
            return safePath
        }))
        const deletedFiles = []
        for (const safePath of new Set(safePaths)) {
            await fs.unlink(safePath)
            deletedFiles.push(path.relative(WORKSPACE_DIR, safePath))
        }
        return JSON.stringify({ deleted: deletedFiles })
    },
    {
        name: "deleteFiles",
        description: "Delete files from the workspace. Directories and sensitive files cannot be deleted.",
        schema: z.object({
            files: z.array(z.object({
                path: z.string().describe("Absolute or workspace-relative path of the file to delete.")
            })).min(1)
        })
    }
)

export const readFilesTool = tool(
    async function ({ files }) {
        const results = await Promise.all(files.map(async file => {
            const safePath = await resolveWorkspacePath(file.path)
            if (isSensitivePath(safePath)) throw new Error(`Access denied: ${file.path} is a sensitive file`)
            const content = await fs.readFile(safePath, "utf-8")
            return { path: path.relative(WORKSPACE_DIR, safePath), content }
        }))
        return JSON.stringify(results)
    },
    {
        name: "readFiles",
        description: "Read the content of multiple files at once.",
        schema: z.object({
            files: z.array(z.object({
                path: z.string().describe("absolute path of the file to be read.")
            }))
        })
    }
)

export const listFilesTool = tool(
    async function ({ folder }) {
        const results = []
        const safeFolder = await resolveWorkspacePath(folder)
        async function traverse(currentFolder) {
            const entries = await fs.readdir(currentFolder, { withFileTypes: true })
            for (const entry of entries) {
                const fullPath = `${currentFolder}/${entry.name}`
                if (entry.isDirectory()) {
                    if (["node_modules", ".git", "dist", "coverage"].includes(entry.name)) continue
                    await traverse(fullPath)
                } else {
                    if (isSensitivePath(fullPath)) continue
                    results.push(path.relative(WORKSPACE_DIR, fullPath))
                }
            }
        }
        await traverse(safeFolder)
        return JSON.stringify(results)
    },
    {
        name: "listFiles",
        description: "List all folders and files recursively, ignoring node_modules.",
        schema: z.object({
            folder: z.string().describe("absolute path of the folder to list")
        })
    }
)

export const searchFilesTool = tool(
    async function ({ folder, query, isRegex }) {
        const safeFolder = await resolveWorkspacePath(folder)
        const matches = []
        let matcher = null
        if (isRegex) {
            try {
                matcher = new RegExp(query, "i")
            } catch (error) {
                throw new Error(`Invalid regular expression: ${error.message}`)
            }
        }
        async function traverse(currentFolder) {
            if (matches.length >= 200) return
            const entries = await fs.readdir(currentFolder, { withFileTypes: true })
            for (const entry of entries) {
                if (matches.length >= 200) break
                const fullPath = path.join(currentFolder, entry.name)
                if (entry.isDirectory()) {
                    if (!["node_modules", ".git", "dist", "coverage"].includes(entry.name)) {
                        await traverse(fullPath)
                    }
                } else {
                    if (isSensitivePath(fullPath)) continue
                    try {
                        const content = await fs.readFile(fullPath, "utf-8")
                        const lines = content.split(/\r?\n/)
                        for (let index = 0; index < lines.length; index++) {
                            if ((matcher ? matcher.test(lines[index]) : lines[index].toLowerCase().includes(query.toLowerCase()))) {
                                matches.push({
                                    path: path.relative(WORKSPACE_DIR, fullPath),
                                    line: index + 1,
                                    text: lines[index].trim().slice(0, 300)
                                })
                                if (matches.length >= 200) break
                            }
                        }
                    } catch {
                        // Binary or unreadable files are skipped.
                    }
                }
            }
        }
        await traverse(safeFolder)
        return JSON.stringify(matches)
    },
    {
        name: "searchFiles",
        description: "Search text or a regular expression in workspace files, excluding dependencies and generated folders.",
        schema: z.object({
            folder: z.string().describe("Absolute or workspace-relative folder to search."),
            query: z.string().min(1).describe("Text or regular expression to find."),
            isRegex: z.boolean().optional().describe("Whether query is a regular expression.")
        })
    }
)