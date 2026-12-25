import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Contents of a backend seed file. The repository is a monorepo and CI
/// checks out all of it, so a missing seed fails the test instead of
/// skipping it.
String readBackendSeed(String name) {
  final file = File('../ebalumba-back/seeds/$name');
  if (!file.existsSync()) {
    fail('backend seed ${file.path} not found next to the client');
  }
  return file.readAsStringSync();
}
