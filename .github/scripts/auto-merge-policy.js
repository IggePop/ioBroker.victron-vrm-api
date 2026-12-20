"use strict";

/**
 * Decides whether a Dependabot pull request may be merged automatically.
 * Used by .github/workflows/dependabot-auto-merge.yml.
 *
 * Rules (all updated dependencies must match):
 * - direct:production: patch updates only
 * - direct:development and indirect (lockfile only): patch and minor updates
 * - major updates, unknown versions or missing metadata: never, merge by hand
 *
 * Dependabot writes name, new version and type into the commit message
 * ("updated-dependencies:"), the old version only into the title
 * ("Bump x from 1.0.0 to 1.0.1") or, for grouped updates, the body
 * ("Updates `x` from 1.0.0 to 1.0.1").
 */

/**
 * Dependencies from the "updated-dependencies:" block of a Dependabot commit message
 *
 * @param {string} commitMessage - Message of the newest commit of the pull request
 * @returns {Record<string, string>[]} One object per dependency, e.g. {"dependency-name": "x", "dependency-type": "indirect"}
 */
function parseMetadata(commitMessage) {
    const block = /updated-dependencies:\n([\s\S]*?)\n\.\.\./.exec(commitMessage ?? "");
    if (!block) {
        return [];
    }
    return block[1]
        .split(/^- /m)
        .filter(entry => entry.trim())
        .map(entry => {
            const result = {};
            for (const match of entry.matchAll(/^\s*(\S+):\s*(.*)$/gm)) {
                result[match[1]] = match[2].replace(/^"(.*)"$/, "$1").trim();
            }
            return result;
        });
}

/**
 * Old and new version per dependency, from the title and the body of the pull request
 *
 * @param {string} title - Title, e.g. "Bump x from 1.0.0 to 1.0.1"
 * @param {string} body - Body, for grouped updates with "Updates `x` from 1.0.0 to 1.0.1"
 * @returns {Map<string, {from: string, to: string}>} Versions by dependency name
 */
function parseVersions(title, body) {
    const versions = new Map();
    const single = /^Bump (\S+) from (\S+) to (\S+)/.exec(title ?? "");
    if (single) {
        versions.set(single[1], { from: single[2], to: single[3] });
    }
    for (const match of (body ?? "").matchAll(/Updates `([^`]+)` from (\S+) to (\S+?)\.?(?:\s|$)/g)) {
        versions.set(match[1], { from: match[2], to: match[3] });
    }
    return versions;
}

/**
 * Kind of a version step; in 0.x a minor step counts as major
 *
 * @param {string} from - Old version
 * @param {string} to - New version
 * @returns {"major" | "minor" | "patch" | undefined} undefined if a version cannot be parsed
 */
function updateType(from, to) {
    const parse = version => /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
    const a = parse(from);
    const b = parse(to);
    if (!a || !b) {
        return undefined;
    }
    if (a[1] !== b[1]) {
        return "major";
    }
    // 0.x: a minor step can break, like a major one
    if (a[1] === "0" && a[2] !== b[2]) {
        return "major";
    }
    return a[2] !== b[2] ? "minor" : a[3] !== b[3] ? "patch" : undefined;
}

const ALLOWED = {
    "direct:production": ["patch"],
    "direct:development": ["patch", "minor"],
    indirect: ["patch", "minor"],
};

/**
 * @param {{title: string, body: string, commitMessage: string}} pr - Title, body and newest commit message of the pull request
 * @returns {{merge: boolean, reasons: string[]}} Whether to merge, and one line per dependency for the log
 */
function decide({ title, body, commitMessage }) {
    const deps = parseMetadata(commitMessage);
    if (!deps.length) {
        return { merge: false, reasons: ["no Dependabot metadata in the commit message"] };
    }
    const versions = parseVersions(title, body);
    const reasons = [];
    let merge = true;
    for (const dep of deps) {
        const name = dep["dependency-name"];
        const version = versions.get(name);
        const type = version ? updateType(version.from, version.to) : undefined;
        const allowed = ALLOWED[dep["dependency-type"]] ?? [];
        const ok = type !== undefined && allowed.includes(type);
        reasons.push(
            `${name} ${version ? `${version.from} -> ${version.to}` : "(old version unknown)"}: ` +
                `${dep["dependency-type"]}, ${type ?? "unknown"} update -> ${ok ? "allowed" : "not allowed"}`,
        );
        merge = merge && ok;
    }
    return { merge, reasons };
}

module.exports = { decide, parseMetadata, parseVersions, updateType };
