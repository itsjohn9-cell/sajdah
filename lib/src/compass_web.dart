import 'dart:async';
import 'dart:js_interop';

import 'package:web/web.dart' as web;

/// Compass heading reading in degrees clockwise from north `[0, 360)`.
class CompassSample {
  const CompassSample({required this.headingDegrees, required this.accuracy});

  final double headingDegrees;
  final int accuracy;
}

@JS()
extension type _WebCompassEvent(JSObject _) implements web.DeviceOrientationEvent {
  external double? get webkitCompassHeading;
  external double? get webkitCompassAccuracy;
}

/// Streams browser `DeviceOrientationEvent` headings where supported cleanly.
Stream<CompassSample> watchCompassHeading() {
  final controller = StreamController<CompassSample>();

  void handleEvent(web.Event rawEvent) {
    final event = rawEvent as _WebCompassEvent;
    final webkitHeading = event.webkitCompassHeading;
    if (webkitHeading != null && !webkitHeading.isNaN) {
      final rawAcc = event.webkitCompassAccuracy;
      final accuracy = (rawAcc == null || rawAcc.isNaN || rawAcc <= 15) ? 3 : 1;
      controller.add(
        CompassSample(
          headingDegrees: ((webkitHeading % 360.0) + 360.0) % 360.0,
          accuracy: accuracy,
        ),
      );
      return;
    }
    final alpha = event.alpha;
    if (event.absolute && alpha != null && !alpha.isNaN) {
      final heading = ((360.0 - alpha) % 360.0 + 360.0) % 360.0;
      controller.add(CompassSample(headingDegrees: heading, accuracy: 2));
    }
  }

  final listener = handleEvent.toJS;
  web.window.addEventListener('deviceorientationabsolute', listener);
  web.window.addEventListener('deviceorientation', listener);

  controller.onCancel = () {
    web.window.removeEventListener('deviceorientationabsolute', listener);
    web.window.removeEventListener('deviceorientation', listener);
    controller.close();
  };

  return controller.stream;
}
