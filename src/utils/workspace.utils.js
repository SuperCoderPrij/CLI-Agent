import fs from "fs/promises"
import path from "path"

export const WORKSPACE_DIR = path.resolve(process.cwd())

export function isWithinWorkspace(targetPath) {
    const resolvedTarget = path.resolve(targetPath)
    if (resolvedTarget === WORKSPACE_DIR) return true
    const relative = path.relative(WORKSPACE_DIR, resolvedTarget)
    return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)
}

export async function resolveWorkspacePath(inputPath) {
    if (typeof inputPath !== "string" || inputPath.trim() === "") {
        throw new Error("A non-empty path is required.")
    }

    const resolved = path.resolve(WORKSPACE_DIR, inputPath)
    if (!isWithinWorkspace(resolved)) {
        throw new Error(`Access denied: path must be inside ${WORKSPACE_DIR}`)
    }

    let existingAncestor = resolved
    while (existingAncestor !== path.parse(existingAncestor).root) {
        try {
            const realAncestor = await fs.realpath(existingAncestor)
            if (!isWithinWorkspace(realAncestor)) {
                throw new Error(`Access denied: path resolves outside ${WORKSPACE_DIR}`)
            }
            break
        } catch (error) {
            if (error.code !== "ENOENT") throw error
            existingAncestor = path.dirname(existingAncestor)
        }
    }

    return resolved
}
