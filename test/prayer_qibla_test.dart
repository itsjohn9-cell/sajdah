import 'package:flutter_test/flutter_test.dart';
import 'package:sijda/src/prayer_math.dart';

void main() {
  test('calculateQibla computes accurate great-circle bearings worldwide', () {
    // Dubai -> Makkah: WSW (~258 deg, ~1626 km)
    final dubai = calculateQibla(25.2048, 55.2708);
    expect(dubai.bearingDegrees, closeTo(258.4, 1.5));
    expect(dubai.distanceKm, closeTo(1626, 35));

    // London -> Makkah: ESE (~119 deg)
    final london = calculateQibla(51.5074, -0.1278);
    expect(london.bearingDegrees, closeTo(118.9, 1.5));

    // New York -> Makkah: ENE (~58.5 deg)
    final ny = calculateQibla(40.7128, -74.0060);
    expect(ny.bearingDegrees, closeTo(58.5, 1.5));

    // Kuala Lumpur -> Makkah: WNW (~292.5 deg)
    final kl = calculateQibla(3.1390, 101.6869);
    expect(kl.bearingDegrees, closeTo(292.5, 1.5));

    // Wrap-around turn angles across 0/360 boundary
    const northBearing = QiblaData(bearingDegrees: 10, compassPoint: 'N', distanceKm: 100);
    expect(northBearing.shortestTurnDegrees(350), closeTo(20, 0.01));
    expect(northBearing.shortestTurnDegrees(25), closeTo(-15, 0.01));
  });

  test('calculatePrayerTimes produces ordered daily times across all conventions', () {
    final day = DateTime(2026, 3, 21);
    for (final method in CalculationMethod.values) {
      final dubai = calculatePrayerTimes(
        date: day,
        latitude: 25.2048,
        longitude: 55.2708,
        timeZoneHours: 4.0,
        method: method,
        asrShadowFactor: 1,
      );
      expect(dubai.fajr.isBefore(dubai.sunrise), isTrue);
      expect(dubai.sunrise.isBefore(dubai.dhuhr), isTrue);
      expect(dubai.dhuhr.isBefore(dubai.asr), isTrue);
      expect(dubai.asr.isBefore(dubai.maghrib), isTrue);
      expect(dubai.maghrib.isBefore(dubai.isha), isTrue);
    }

    // Umm al-Qura Isha is strictly +90 minutes after Maghrib
    final makkah = calculatePrayerTimes(
      date: day,
      latitude: 21.4225,
      longitude: 39.8262,
      timeZoneHours: 3.0,
      method: CalculationMethod.makkah,
    );
    expect(makkah.isha.difference(makkah.maghrib).inMinutes, 90);

    // Hanafi Asr (2x shadow) is always later than Standard Asr (1x shadow)
    final standard = calculatePrayerTimes(
      date: day,
      latitude: 24.8607,
      longitude: 67.0011,
      timeZoneHours: 5.0,
      asrShadowFactor: 1,
    );
    final hanafi = calculatePrayerTimes(
      date: day,
      latitude: 24.8607,
      longitude: 67.0011,
      timeZoneHours: 5.0,
      asrShadowFactor: 2,
    );
    expect(hanafi.asr.isAfter(standard.asr), isTrue);

    // High-latitude fallback never throws or returns invalid dates
    final highLat = calculatePrayerTimes(
      date: DateTime(2026, 6, 21),
      latitude: 64.1466,
      longitude: -21.9426,
      timeZoneHours: 0.0,
    );
    expect(highLat.dhuhr.hour, inInclusiveRange(11, 15));
  });

  test('nextPrayer advances through day and wraps to next day Fajr after Isha', () {
    final day = DateTime(2026, 5, 10);
    final times = calculatePrayerTimes(
      date: day,
      latitude: 25.2048,
      longitude: 55.2708,
      timeZoneHours: 4.0,
    );
    final afterFajr = times.fajr.add(const Duration(minutes: 10));
    expect(times.nextPrayer(afterFajr).$1, 'Dhuhr');

    final afterIsha = times.isha.add(const Duration(minutes: 10));
    final next = times.nextPrayer(afterIsha);
    expect(next.$1, 'Fajr');
    expect(next.$2.day, day.add(const Duration(days: 1)).day);
  });

  test('gregorianToHijri converts dates offline cleanly and supports moon-sighting offsets', () {
    // Feb 20, 2026 falls within Ramadan 1447 AH
    final ramadanDay = gregorianToHijri(DateTime(2026, 2, 20));
    expect(ramadanDay.year, 1447);
    expect(ramadanDay.month, 9);
    expect(ramadanDay.isRamadan, isTrue);
    expect(ramadanDay.monthNameEn, 'Ramadan');
    expect(ramadanDay.monthNameAr, 'رمضان');

    final shifted = gregorianToHijri(DateTime(2026, 2, 20), dayOffset: 1);
    expect(shifted.day, isNot(ramadanDay.day));
  });
}
