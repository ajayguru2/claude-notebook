import { readdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

// ─── Types ────────────────────────────────────────────────────────────

export interface DirectoryEntry {
  name: string;
  path: string;
  type: 'directory' | 'file';
  isGitRepo: boolean;
  childCount?: number | undefined;
}

export interface SuggestedRepo {
  name: string;
  path: string;
  hasClaudeMd: boolean;
}

// ─── Scanner ──────────────────────────────────────────────────────────

/**
 * Scans the local filesystem for directories and git repos.
 */
export class DirectoryScanner {

  /**
   * List contents of a directory, showing only directories and key files.
   */
  async listDirectory(dirPath: string): Promise<DirectoryEntry[]> {
    const entries: DirectoryEntry[] = [];

    try {
      const items = await readdir(dirPath, { withFileTypes: true });

      for (const item of items) {
        // Skip hidden files/dirs except .git
        if (item.name.startsWith('.') && item.name !== '.git') continue;
        // Skip common noise
        if (['node_modules', '__pycache__', '.build', 'dist', 'build'].includes(item.name)) continue;

        const fullPath = join(dirPath, item.name);

        if (item.isDirectory()) {
          const isGit = await this.isGitRepo(fullPath);
          let childCount: number | undefined;
          try {
            const children = await readdir(fullPath);
            childCount = children.length;
          } catch {
            childCount = undefined;
          }

          entries.push({
            name: item.name,
            path: fullPath,
            type: 'directory',
            isGitRepo: isGit,
            childCount,
          });
        }
      }

      // Sort: git repos first, then alphabetical
      entries.sort((a, b) => {
        if (a.isGitRepo && !b.isGitRepo) return -1;
        if (!a.isGitRepo && b.isGitRepo) return 1;
        return a.name.localeCompare(b.name);
      });

    } catch (err) {
      throw new Error(`Cannot read directory: ${dirPath}`);
    }

    return entries;
  }

  /**
   * Find git repos in common project locations.
   * Returns a curated list of repos the user likely wants to work with.
   */
  async findSuggestedRepos(): Promise<SuggestedRepo[]> {
    const home = homedir();
    const repos: SuggestedRepo[] = [];

    // Common project locations
    const searchPaths = [
      home,
      join(home, 'Projects'),
      join(home, 'Developer'),
      join(home, 'Documents'),
      join(home, 'Code'),
      join(home, 'repos'),
      join(home, 'src'),
      join(home, 'Play'),
      join(home, 'work'),
      join(home, 'Work'),
      join(home, 'Desktop'),
    ];

    for (const searchPath of searchPaths) {
      try {
        await access(searchPath);
      } catch {
        continue; // Directory doesn't exist
      }

      try {
        const items = await readdir(searchPath, { withFileTypes: true });

        for (const item of items) {
          if (!item.isDirectory()) continue;
          if (item.name.startsWith('.')) continue;
          if (['node_modules', 'Library', 'Applications', 'Music', 'Movies', 'Pictures'].includes(item.name)) continue;

          const fullPath = join(searchPath, item.name);

          if (await this.isGitRepo(fullPath)) {
            const hasClaudeMd = await this.fileExists(join(fullPath, 'CLAUDE.md'));
            repos.push({
              name: item.name,
              path: fullPath,
              hasClaudeMd,
            });
          }
        }
      } catch {
        continue;
      }
    }

    // Deduplicate by path
    const seen = new Set<string>();
    const unique = repos.filter(r => {
      if (seen.has(r.path)) return false;
      seen.add(r.path);
      return true;
    });

    // Sort: CLAUDE.md repos first, then alphabetical
    unique.sort((a, b) => {
      if (a.hasClaudeMd && !b.hasClaudeMd) return -1;
      if (!a.hasClaudeMd && b.hasClaudeMd) return 1;
      return a.name.localeCompare(b.name);
    });

    return unique;
  }

  private async isGitRepo(dirPath: string): Promise<boolean> {
    return this.fileExists(join(dirPath, '.git'));
  }

  private async fileExists(filePath: string): Promise<boolean> {
    try {
      await access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}
