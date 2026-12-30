import ExpoModulesCore

// Keeps PearGuard's data out of iCloud Backup.
//
// The rules, the children's activity and this phone's own key are in
// <Documents>/pearguard. The key belongs to this phone only: a new phone opens a backup
// saved in PearGuard's settings, or pairs again.
//
// Setting NSURLIsExcludedFromBackupKey on a folder covers everything beneath it. It is
// set again on every launch: the flag lives in the filesystem, so a new folder starts
// without it. Copied from PearList.
public class BackupExclusionModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BackupExclusion")

    // Mark `path` (a plain filesystem path, no file:// scheme) as excluded from
    // iCloud and iTunes backups. Returns false rather than throwing when the path
    // does not exist yet or the flag cannot be set - the caller treats this as
    // best-effort and the app must still run if it fails.
    AsyncFunction("exclude") { (path: String) -> Bool in
      var url = URL(fileURLWithPath: path)
      guard FileManager.default.fileExists(atPath: url.path) else { return false }
      do {
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try url.setResourceValues(values)
        return true
      } catch {
        return false
      }
    }

    // Read the flag back, so the app can verify rather than assume. Returns nil
    // when the path does not exist or the value cannot be read.
    AsyncFunction("isExcluded") { (path: String) -> Bool? in
      let url = URL(fileURLWithPath: path)
      guard FileManager.default.fileExists(atPath: url.path) else { return nil }
      return (try? url.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup
    }
  }
}
