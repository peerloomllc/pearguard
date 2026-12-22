import BackgroundTasks
import React

@objc(PearGuardBGSync)
class BackgroundSyncModule: RCTEventEmitter {
  // The running shell, if there is one. iOS used to end the app soon after it
  // was left, so a task always came with a cold start, which asks
  // checkPendingBGSync. Now the app sleeps (src/iosSleep.js) and a task wakes
  // it, so the shell has to be told.
  private static weak var shared: BackgroundSyncModule?
  private var hasListeners = false

  override init() {
    super.init()
    BackgroundSyncModule.shared = self
  }

  @objc override func supportedEvents() -> [String] { return ["bgSyncTask", "bgSyncLimit"] }
  override func startObserving() { hasListeners = true }
  override func stopObserving() { hasListeners = false }

  // iOS gives a sync about 30 s. The app stays connected for 10 s after the
  // limit (src/iosSleep.js), so the limit leaves room for that.
  private static func tellShell() {
    DispatchQueue.main.async { send("bgSyncTask") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 12) { send("bgSyncLimit") }
  }

  private static func send(_ name: String) {
    guard let shell = shared, shell.hasListeners else { return }
    shell.sendEvent(withName: name, body: nil)
  }

  static let taskIdentifier = "com.pearguard.bgsync"
  private static let lock = NSLock()
  private static var pendingTask: BGAppRefreshTask?
  private static var expirationTimer: Timer?

  static func handleBGTask(_ task: BGAppRefreshTask) {
    lock.lock()
    pendingTask = task
    lock.unlock()
    DispatchQueue.main.async {
      let timer = Timer.scheduledTimer(withTimeInterval: 25, repeats: false) { _ in
        lock.lock()
        pendingTask?.setTaskCompleted(success: false)
        pendingTask = nil
        expirationTimer = nil
        lock.unlock()
      }
      lock.lock()
      expirationTimer = timer
      lock.unlock()
    }
    task.expirationHandler = {
      lock.lock()
      expirationTimer?.invalidate()
      expirationTimer = nil
      pendingTask?.setTaskCompleted(success: false)
      pendingTask = nil
      lock.unlock()
    }
    scheduleNext()
    tellShell()
  }

  static func scheduleNext() {
    let request = BGAppRefreshTaskRequest(identifier: taskIdentifier)
    request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
    try? BGTaskScheduler.shared.submit(request)
  }

  @objc func checkPendingBGSync(
    _ resolve: RCTPromiseResolveBlock,
    reject: RCTPromiseRejectBlock
  ) {
    BackgroundSyncModule.lock.lock()
    let hasPending = BackgroundSyncModule.pendingTask != nil
    BackgroundSyncModule.lock.unlock()
    resolve(hasPending)
  }

  @objc func completeBGSync(_ success: NSNumber) {
    BackgroundSyncModule.lock.lock()
    BackgroundSyncModule.expirationTimer?.invalidate()
    BackgroundSyncModule.expirationTimer = nil
    BackgroundSyncModule.pendingTask?.setTaskCompleted(success: success.boolValue)
    BackgroundSyncModule.pendingTask = nil
    BackgroundSyncModule.lock.unlock()
  }

  @objc override static func requiresMainQueueSetup() -> Bool { return false }
}
