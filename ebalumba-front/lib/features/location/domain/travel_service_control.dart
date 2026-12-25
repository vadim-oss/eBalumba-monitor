/// State of the travel-mode foreground service.
enum TravelServiceState { stopped, running, suspendedBySystem }

/// Starts, stops and observes the travel-mode foreground service (Android);
/// on other platforms the service never runs.
abstract interface class TravelServiceControl {
  Future<TravelServiceState> readState();

  /// Starts the foreground service; call only from a visible screen.
  /// [precise] selects the location priority and the travel location
  /// policy. Reports running only once the service entered the foreground;
  /// a refused or failed start reports stopped.
  Future<TravelServiceState> start({required bool precise});

  Future<TravelServiceState> stop();

  /// Fires when the travel service saved a new region from the background,
  /// so the visible app can re-read it.
  Stream<void> get regionChanges;
}
