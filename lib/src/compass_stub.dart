import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Compass heading reading in degrees clockwise from north `[0, 360)`.
class CompassSample {
  const CompassSample({required this.headingDegrees, required this.accuracy});

  final double headingDegrees;
  final int accuracy;
}

const EventChannel _compassChannel = EventChannel('sijda/compass');

/// Streams live compass headings on Android hardware sensors cleanly.
Stream<CompassSample> watchCompassHeading() {
  if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) {
    return const Stream<CompassSample>.empty();
  }
  return _compassChannel
      .receiveBroadcastStream()
      .map((event) {
        if (event is Map) {
          final rawHeading = event['heading'];
          final rawAccuracy = event['accuracy'];
          if (rawHeading is num && rawHeading.isFinite) {
            return CompassSample(
              headingDegrees: ((rawHeading.toDouble() % 360.0) + 360.0) % 360.0,
              accuracy: rawAccuracy is int ? rawAccuracy : 2,
            );
          }
        }
        return null;
      })
      .where((sample) => sample != null)
      .cast<CompassSample>()
      .handleError((_) {});
}
