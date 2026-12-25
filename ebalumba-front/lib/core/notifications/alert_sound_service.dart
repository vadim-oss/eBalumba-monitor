import 'package:flutter/services.dart';

class AlertSoundService {
  Future<void> play() {
    return SystemSound.play(SystemSoundType.alert);
  }
}
