import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import crypto from "node:crypto"
import {
    isWithinWorkspace,
    resolveWorkspacePath,
    WORKSPACE_DIR
} from "../src/utils/workspace.utils.js"
import { isAllowedExecutable } from "../src/ai/tools/commands.tool.js"
import { availableTools } from "../src/ai/tools/index.js"
import { deleteFilesTool } from "../src/ai/tools/files.tool.js"

test("workspace accepts the workspace root", () => {
    assert.equal(isWithinWorkspace(WORKSPACE_DIR), true)
})

test("workspace accepts nested paths", () => {
    assert.equal(isWithinWorkspace(path.join(WORKSPACE_DIR, "src", "main.js")), true)
})

test("workspace rejects outside paths", () => {
    assert.equal(isWithinWorkspace(path.resolve(WORKSPACE_DIR, "..", "outside")), false)
})

test("resolveWorkspacePath accepts relative workspace paths", async () => {
    const resolved = await resolveWorkspacePath("src/main.js")
    assert.equal(resolved, path.join(WORKSPACE_DIR, "src", "main.js"))
})

test("resolveWorkspacePath rejects outside paths", async () => {
    await assert.rejects(
        resolveWorkspacePath(path.resolve(WORKSPACE_DIR, "..", "outside")),
        /Access denied/
    )
})

test("command allowlist accepts project tools", () => {
    assert.equal(isAllowedExecutable("node"), true)
    assert.equal(isAllowedExecutable("npm"), true)
    assert.equal(isAllowedExecutable("/usr/bin/git"), true)
})

test("command allowlist rejects shells and system tools", () => {
    assert.equal(isAllowedExecutable("bash"), false)
    assert.equal(isAllowedExecutable("sh"), false)
    assert.equal(isAllowedExecutable("curl"), false)
    assert.equal(isAllowedExecutable("rm"), false)
})

test("upsertFiles tool name matches the provider call name", () => {
    assert.ok(availableTools.some(tool => tool.name === "upsertFiles"))
})

test("registered and model-bound tools use the same set", () => {
    assert.deepEqual(
        availableTools.map(tool => tool.name).sort(),
        ["deleteFiles", "executeCommand", "listFiles", "readFiles", "searchFiles", "upsertFiles"].sort()
    )
})

test("deleteFiles removes a workspace file", async () => {
    const filePath = path.join(WORKSPACE_DIR, `.delete-tool-test-${crypto.randomUUID()}.txt`)
    await fs.writeFile(filePath, "temporary test content")

    try {
        await deleteFilesTool.invoke({ files: [{ path: filePath }] })
        await assert.rejects(fs.access(filePath), { code: "ENOENT" })
    } finally {
        await fs.unlink(filePath).catch(error => {
            if (error.code !== "ENOENT") throw error
        })
    }
})

test("deleteFiles rejects paths outside the workspace", async () => {
    const outsidePath = path.resolve(WORKSPACE_DIR, "..", "outside-delete-test.txt")
    await assert.rejects(
        deleteFilesTool.invoke({ files: [{ path: outsidePath }] }),
        /Access denied/
    )
})

test("deleteFiles refuses directories and sensitive paths", async () => {
    await assert.rejects(
        deleteFilesTool.invoke({ files: [{ path: WORKSPACE_DIR }] }),
        /Deletion is limited to files/
    )
    await assert.rejects(
        deleteFilesTool.invoke({ files: [{ path: path.join(WORKSPACE_DIR, ".env") }] }),
        /sensitive file/
    )
})
