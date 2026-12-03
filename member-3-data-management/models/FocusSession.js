class FocusSession {
  constructor({
    id,
    startTime,
    endTime = null,
    duration,
    expiresAt,
    status = "ACTIVE",
    userId,
    deviceId
  }) {
    this.id = id;
    this.startTime = startTime;
    this.endTime = endTime;
    this.duration = duration; // Minutes
    this.expiresAt = expiresAt;
    this.status = status; // ACTIVE | STOPPED | EXPIRED
    this.userId = userId;
    this.deviceId = deviceId;
  }
}

module.exports = FocusSession;
