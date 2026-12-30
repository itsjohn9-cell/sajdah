import 'dart:math' as math;

/// Geographical coordinates of the Ka'bah in Makkah.
const double kaabaLatitude = 21.422487;
const double kaabaLongitude = 39.826206;

/// Supported standard astronomical prayer-time calculation conventions.
enum CalculationMethod {
  mwl(
    id: 'mwl',
    label: 'Muslim World League (MWL)',
    fajrAngle: 18.0,
    ishaAngle: 17.0,
  ),
  makkah(
    id: 'makkah',
    label: 'Umm al-Qura University, Makkah',
    fajrAngle: 18.5,
    ishaOffsetMinutes: 90,
  ),
  karachi(
    id: 'karachi',
    label: 'Univ. of Islamic Sciences, Karachi',
    fajrAngle: 18.0,
    ishaAngle: 18.0,
  ),
  isna(
    id: 'isna',
    label: 'ISNA (North America)',
    fajrAngle: 15.0,
    ishaAngle: 15.0,
  ),
  egypt(
    id: 'egypt',
    label: 'Egyptian General Authority',
    fajrAngle: 19.5,
    ishaAngle: 17.5,
  ),
  tehran(
    id: 'tehran',
    label: 'Inst. of Geophysics, Tehran',
    fajrAngle: 17.7,
    maghribAngle: 4.5,
    ishaAngle: 14.0,
  ),
  jafari(
    id: 'jafari',
    label: 'Jafari (Ithna-Ashari)',
    fajrAngle: 16.0,
    maghribAngle: 4.0,
    ishaAngle: 14.0,
  );

  const CalculationMethod({
    required this.id,
    required this.label,
    required this.fajrAngle,
    this.maghribAngle,
    this.ishaAngle,
    this.ishaOffsetMinutes,
  });

  final String id;
  final String label;
  final double fajrAngle;
  final double? maghribAngle;
  final double? ishaAngle;
  final int? ishaOffsetMinutes;

  static CalculationMethod fromId(String id) => CalculationMethod.values
      .firstWhere((m) => m.id == id, orElse: () => CalculationMethod.mwl);
}

/// Offline curated city preset with coordinates and standard UTC offset.
class PrayerCity {
  const PrayerCity({
    required this.id,
    required this.name,
    required this.country,
    required this.latitude,
    required this.longitude,
    required this.timeZoneHours,
  });

  final String id;
  final String name;
  final String country;
  final double latitude;
  final double longitude;
  final double timeZoneHours;

  String get displayLabel => '$name, $country';
}

const bundledPrayerCities = <PrayerCity>[
  PrayerCity(id: 'makkah', name: 'Makkah', country: 'Saudi Arabia', latitude: 21.4225, longitude: 39.8262, timeZoneHours: 3.0),
  PrayerCity(id: 'madinah', name: 'Madinah', country: 'Saudi Arabia', latitude: 24.4672, longitude: 39.6111, timeZoneHours: 3.0),
  PrayerCity(id: 'riyadh', name: 'Riyadh', country: 'Saudi Arabia', latitude: 24.7136, longitude: 46.6753, timeZoneHours: 3.0),
  PrayerCity(id: 'jeddah', name: 'Jeddah', country: 'Saudi Arabia', latitude: 21.5433, longitude: 39.1728, timeZoneHours: 3.0),
  PrayerCity(id: 'dubai', name: 'Dubai', country: 'UAE', latitude: 25.2048, longitude: 55.2708, timeZoneHours: 4.0),
  PrayerCity(id: 'abudhabi', name: 'Abu Dhabi', country: 'UAE', latitude: 24.4539, longitude: 54.3773, timeZoneHours: 4.0),
  PrayerCity(id: 'doha', name: 'Doha', country: 'Qatar', latitude: 25.2854, longitude: 51.5310, timeZoneHours: 3.0),
  PrayerCity(id: 'kuwait', name: 'Kuwait City', country: 'Kuwait', latitude: 29.3759, longitude: 47.9774, timeZoneHours: 3.0),
  PrayerCity(id: 'muscat', name: 'Muscat', country: 'Oman', latitude: 23.5880, longitude: 58.3829, timeZoneHours: 4.0),
  PrayerCity(id: 'manama', name: 'Manama', country: 'Bahrain', latitude: 26.2285, longitude: 50.5860, timeZoneHours: 3.0),
  PrayerCity(id: 'amman', name: 'Amman', country: 'Jordan', latitude: 31.9454, longitude: 35.9284, timeZoneHours: 3.0),
  PrayerCity(id: 'baghdad', name: 'Baghdad', country: 'Iraq', latitude: 33.3152, longitude: 44.3661, timeZoneHours: 3.0),
  PrayerCity(id: 'cairo', name: 'Cairo', country: 'Egypt', latitude: 30.0444, longitude: 31.2357, timeZoneHours: 2.0),
  PrayerCity(id: 'istanbul', name: 'Istanbul', country: 'Turkey', latitude: 41.0082, longitude: 28.9784, timeZoneHours: 3.0),
  PrayerCity(id: 'ankara', name: 'Ankara', country: 'Turkey', latitude: 39.9334, longitude: 32.8597, timeZoneHours: 3.0),
  PrayerCity(id: 'tehran', name: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.3890, timeZoneHours: 3.5),
  PrayerCity(id: 'karachi', name: 'Karachi', country: 'Pakistan', latitude: 24.8607, longitude: 67.0011, timeZoneHours: 5.0),
  PrayerCity(id: 'lahore', name: 'Lahore', country: 'Pakistan', latitude: 31.5204, longitude: 74.3587, timeZoneHours: 5.0),
  PrayerCity(id: 'islamabad', name: 'Islamabad', country: 'Pakistan', latitude: 33.6844, longitude: 73.0479, timeZoneHours: 5.0),
  PrayerCity(id: 'delhi', name: 'New Delhi', country: 'India', latitude: 28.6139, longitude: 77.2090, timeZoneHours: 5.5),
  PrayerCity(id: 'mumbai', name: 'Mumbai', country: 'India', latitude: 19.0760, longitude: 72.8777, timeZoneHours: 5.5),
  PrayerCity(id: 'hyderabad', name: 'Hyderabad', country: 'India', latitude: 17.3850, longitude: 78.4867, timeZoneHours: 5.5),
  PrayerCity(id: 'dhaka', name: 'Dhaka', country: 'Bangladesh', latitude: 23.8103, longitude: 90.4125, timeZoneHours: 6.0),
  PrayerCity(id: 'kualalumpur', name: 'Kuala Lumpur', country: 'Malaysia', latitude: 3.1390, longitude: 101.6869, timeZoneHours: 8.0),
  PrayerCity(id: 'singapore', name: 'Singapore', country: 'Singapore', latitude: 1.3521, longitude: 103.8198, timeZoneHours: 8.0),
  PrayerCity(id: 'jakarta', name: 'Jakarta', country: 'Indonesia', latitude: -6.2088, longitude: 106.8456, timeZoneHours: 7.0),
  PrayerCity(id: 'london', name: 'London', country: 'UK', latitude: 51.5074, longitude: -0.1278, timeZoneHours: 0.0),
  PrayerCity(id: 'birmingham', name: 'Birmingham', country: 'UK', latitude: 52.4862, longitude: -1.8904, timeZoneHours: 0.0),
  PrayerCity(id: 'paris', name: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522, timeZoneHours: 1.0),
  PrayerCity(id: 'berlin', name: 'Berlin', country: 'Germany', latitude: 52.5200, longitude: 13.4050, timeZoneHours: 1.0),
  PrayerCity(id: 'amsterdam', name: 'Amsterdam', country: 'Netherlands', latitude: 52.3676, longitude: 4.9041, timeZoneHours: 1.0),
  PrayerCity(id: 'madrid', name: 'Madrid', country: 'Spain', latitude: 40.4168, longitude: -3.7038, timeZoneHours: 1.0),
  PrayerCity(id: 'casablanca', name: 'Casablanca', country: 'Morocco', latitude: 33.5731, longitude: -7.5898, timeZoneHours: 1.0),
  PrayerCity(id: 'algiers', name: 'Algiers', country: 'Algeria', latitude: 36.7538, longitude: 3.0588, timeZoneHours: 1.0),
  PrayerCity(id: 'tunis', name: 'Tunis', country: 'Tunisia', latitude: 36.8065, longitude: 10.1815, timeZoneHours: 1.0),
  PrayerCity(id: 'nairobi', name: 'Nairobi', country: 'Kenya', latitude: -1.2921, longitude: 36.8219, timeZoneHours: 3.0),
  PrayerCity(id: 'lagos', name: 'Lagos', country: 'Nigeria', latitude: 6.5244, longitude: 3.3792, timeZoneHours: 1.0),
  PrayerCity(id: 'johannesburg', name: 'Johannesburg', country: 'South Africa', latitude: -26.2041, longitude: 28.0473, timeZoneHours: 2.0),
  PrayerCity(id: 'newyork', name: 'New York', country: 'USA', latitude: 40.7128, longitude: -74.0060, timeZoneHours: -5.0),
  PrayerCity(id: 'chicago', name: 'Chicago', country: 'USA', latitude: 41.8781, longitude: -87.6298, timeZoneHours: -6.0),
  PrayerCity(id: 'houston', name: 'Houston', country: 'USA', latitude: 29.7604, longitude: -95.3698, timeZoneHours: -6.0),
  PrayerCity(id: 'losangeles', name: 'Los Angeles', country: 'USA', latitude: 34.0522, longitude: -118.2437, timeZoneHours: -8.0),
  PrayerCity(id: 'toronto', name: 'Toronto', country: 'Canada', latitude: 43.6532, longitude: -79.3832, timeZoneHours: -5.0),
  PrayerCity(id: 'sydney', name: 'Sydney', country: 'Australia', latitude: -33.8688, longitude: 151.2093, timeZoneHours: 10.0),
  PrayerCity(id: 'melbourne', name: 'Melbourne', country: 'Australia', latitude: -37.8136, longitude: 144.9631, timeZoneHours: 10.0),
  PrayerCity(id: 'tokyo', name: 'Tokyo', country: 'Japan', latitude: 35.6762, longitude: 139.6503, timeZoneHours: 9.0),
];

PrayerCity findPrayerCity(String id) => bundledPrayerCities.firstWhere(
  (c) => c.id == id,
  orElse: () => bundledPrayerCities.first,
);

/// Great-circle bearing and Haversine distance to the Ka'bah.
class QiblaData {
  const QiblaData({
    required this.bearingDegrees,
    required this.compassPoint,
    required this.distanceKm,
  });

  final double bearingDegrees;
  final String compassPoint;
  final double distanceKm;

  /// Signed clockwise delta in (-180, 180] from device [heading] to Qibla.
  double shortestTurnDegrees(double heading) {
    final diff = (bearingDegrees - heading) % 360.0;
    return diff > 180.0 ? diff - 360.0 : (diff <= -180.0 ? diff + 360.0 : diff);
  }
}

double _degToRad(double deg) => deg * (math.pi / 180.0);
double _radToDeg(double rad) => rad * (180.0 / math.pi);

double _fixAngle(double deg) {
  final r = deg % 360.0;
  return r < 0 ? r + 360.0 : r;
}

double _fixHour(double hour) {
  final r = hour % 24.0;
  return r < 0 ? r + 24.0 : r;
}

/// Calculates true-north Qibla bearing in degrees and distance to Makkah.
QiblaData calculateQibla(double latitude, double longitude) {
  final lat1 = _degToRad(latitude);
  final lat2 = _degToRad(kaabaLatitude);
  final dLon = _degToRad(kaabaLongitude - longitude);

  final y = math.sin(dLon);
  final x = math.cos(lat1) * math.tan(lat2) - math.sin(lat1) * math.cos(dLon);
  final bearing = (y == 0 && x == 0) ? 0.0 : _fixAngle(_radToDeg(math.atan2(y, x)));

  final dLat = lat2 - lat1;
  final a =
      math.pow(math.sin(dLat / 2), 2) +
      math.cos(lat1) * math.cos(lat2) * math.pow(math.sin(dLon / 2), 2);
  final c = 2 * math.atan2(math.sqrt(a), math.sqrt((1 - a).clamp(0.0, 1.0)));
  const earthRadiusKm = 6371.0088;
  final distanceKm = earthRadiusKm * c;

  return QiblaData(
    bearingDegrees: bearing,
    compassPoint: formatCompassPoint(bearing),
    distanceKm: distanceKm,
  );
}

String formatCompassPoint(double degrees) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  final index = ((_fixAngle(degrees) + 22.5) / 45.0).floor() % 8;
  return dirs[index];
}

/// Calculated daily prayer timestamps for a single Gregorian calendar date.
class DailyPrayerTimes {
  const DailyPrayerTimes({
    required this.date,
    required this.fajr,
    required this.sunrise,
    required this.dhuhr,
    required this.asr,
    required this.maghrib,
    required this.isha,
  });

  final DateTime date;
  final DateTime fajr;
  final DateTime sunrise;
  final DateTime dhuhr;
  final DateTime asr;
  final DateTime maghrib;
  final DateTime isha;

  List<(String id, DateTime time)> get ordered => [
    ('Fajr', fajr),
    ('Sunrise', sunrise),
    ('Dhuhr', dhuhr),
    ('Asr', asr),
    ('Maghrib', maghrib),
    ('Isha', isha),
  ];

  /// Returns `(prayerId, prayerTime)` for the upcoming obligatory prayer.
  (String id, DateTime time) nextPrayer(DateTime now) {
    final candidates = [
      ('Fajr', fajr),
      ('Dhuhr', dhuhr),
      ('Asr', asr),
      ('Maghrib', maghrib),
      ('Isha', isha),
    ];
    for (final entry in candidates) {
      if (entry.$2.isAfter(now)) return entry;
    }
    return ('Fajr', fajr.add(const Duration(days: 1)));
  }
}

double _julianDay(int year, int month, int day) {
  var y = year;
  var m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  final a = (y / 100).floor();
  final b = 2 - a + (a / 4).floor();
  return (365.25 * (y + 4716)).floorToDouble() +
      (30.6001 * (m + 1)).floorToDouble() +
      day +
      b -
      1524.5;
}

({double declinationDeg, double equationHours}) _sunPosition(double jd) {
  final d = jd - 2451545.0;
  final g = _fixAngle(357.529 + 0.98560028 * d);
  final q = _fixAngle(280.459 + 0.98564736 * d);
  final l = _fixAngle(
    q +
        1.915 * math.sin(_degToRad(g)) +
        0.020 * math.sin(_degToRad(2 * g)),
  );
  final e = 23.439 - 0.00000036 * d;
  final ra =
      _radToDeg(
        math.atan2(
          math.cos(_degToRad(e)) * math.sin(_degToRad(l)),
          math.cos(_degToRad(l)),
        ),
      ) /
      15.0;
  final decl = _radToDeg(
    math.asin(math.sin(_degToRad(e)) * math.sin(_degToRad(l))),
  );
  final eqt = q / 15.0 - _fixHour(ra);
  return (declinationDeg: decl, equationHours: eqt);
}

double _midDayHours(double jd, double fractionOfDay) {
  final eqt = _sunPosition(jd + fractionOfDay).equationHours;
  return _fixHour(12.0 - eqt);
}

double? _sunAngleTimeHours(
  double jd,
  double latitude,
  double fractionOfDay,
  double targetAltitudeDeg, {
  required bool afterNoon,
}) {
  final decl = _sunPosition(jd + fractionOfDay).declinationDeg;
  final noon = _midDayHours(jd, fractionOfDay);
  final numerator =
      math.sin(_degToRad(targetAltitudeDeg)) -
      math.sin(_degToRad(latitude)) * math.sin(_degToRad(decl));
  final denominator =
      math.cos(_degToRad(latitude)) * math.cos(_degToRad(decl));
  if (denominator.abs() < 1e-9) return null;
  final cosH = numerator / denominator;
  if (cosH < -1.0 || cosH > 1.0) return null;
  final hourAngle = _radToDeg(math.acos(cosH)) / 15.0;
  return noon + (afterNoon ? hourAngle : -hourAngle);
}

double? _asrTimeHours(
  double jd,
  double latitude,
  double fractionOfDay,
  int shadowFactor,
) {
  final decl = _sunPosition(jd + fractionOfDay).declinationDeg;
  final altitudeDeg = _radToDeg(
    math.atan(
      1.0 / (shadowFactor + math.tan(_degToRad((latitude - decl).abs()))),
    ),
  );
  return _sunAngleTimeHours(
    jd,
    latitude,
    fractionOfDay,
    altitudeDeg,
    afterNoon: true,
  );
}

DateTime _hoursToDateTime(DateTime day, double hours) {
  var normalized = hours % 24.0;
  if (normalized < 0) normalized += 24.0;
  final totalMinutes = (normalized * 60.0).round();
  final h = (totalMinutes ~/ 60) % 24;
  final m = totalMinutes % 60;
  return DateTime(day.year, day.month, day.day, h, m);
}

/// Computes offline astronomical prayer times for [date] using pure Dart solar math.
DailyPrayerTimes calculatePrayerTimes({
  required DateTime date,
  required double latitude,
  required double longitude,
  required double timeZoneHours,
  CalculationMethod method = CalculationMethod.mwl,
  int asrShadowFactor = 1,
}) {
  final cleanDate = DateTime(date.year, date.month, date.day);
  final jd = _julianDay(cleanDate.year, cleanDate.month, cleanDate.day) -
      longitude / (15.0 * 24.0);

  // Iterative pass: compute approximate local times then adjust to UTC zone offset.
  double offsetHours(double? utcHour, double fallbackHour) =>
      (utcHour ?? fallbackHour) + timeZoneHours - longitude / 15.0;

  final fajrRaw = _sunAngleTimeHours(
    jd,
    latitude,
    5.0 / 24.0,
    -method.fajrAngle,
    afterNoon: false,
  );
  final sunriseRaw = _sunAngleTimeHours(
    jd,
    latitude,
    6.0 / 24.0,
    -0.833,
    afterNoon: false,
  );
  final dhuhrRaw = _midDayHours(jd, 12.0 / 24.0);
  final asrRaw = _asrTimeHours(jd, latitude, 13.0 / 24.0, asrShadowFactor);
  final sunsetRaw = _sunAngleTimeHours(
    jd,
    latitude,
    18.0 / 24.0,
    -0.833,
    afterNoon: true,
  );

  final maghribRaw = method.maghribAngle != null
      ? _sunAngleTimeHours(
          jd,
          latitude,
          18.0 / 24.0,
          -method.maghribAngle!,
          afterNoon: true,
        )
      : sunsetRaw;

  final fajrH = offsetHours(fajrRaw, 5.0 - timeZoneHours + longitude / 15.0);
  final sunriseH = offsetHours(sunriseRaw, 6.0 - timeZoneHours + longitude / 15.0);
  final dhuhrH = offsetHours(dhuhrRaw, 12.0 - timeZoneHours + longitude / 15.0);
  final asrH = offsetHours(asrRaw, 15.5 - timeZoneHours + longitude / 15.0);
  final maghribH = offsetHours(maghribRaw, 18.0 - timeZoneHours + longitude / 15.0);

  double ishaH;
  if (method.ishaOffsetMinutes != null) {
    ishaH = maghribH + method.ishaOffsetMinutes! / 60.0;
  } else {
    final ishaRaw = _sunAngleTimeHours(
      jd,
      latitude,
      19.0 / 24.0,
      -(method.ishaAngle ?? 17.0),
      afterNoon: true,
    );
    ishaH = ishaRaw != null
        ? offsetHours(ishaRaw, 19.5 - timeZoneHours + longitude / 15.0)
        : maghribH + 1.5;
  }

  return DailyPrayerTimes(
    date: cleanDate,
    fajr: _hoursToDateTime(cleanDate, fajrH),
    sunrise: _hoursToDateTime(cleanDate, sunriseH),
    dhuhr: _hoursToDateTime(cleanDate, dhuhrH),
    asr: _hoursToDateTime(cleanDate, asrH),
    maghrib: _hoursToDateTime(cleanDate, maghribH),
    isha: _hoursToDateTime(cleanDate, ishaH),
  );
}

String formatPrayerClock(DateTime time, {bool use24Hour = false}) {
  final minute = time.minute.toString().padLeft(2, '0');
  if (use24Hour) {
    final hour = time.hour.toString().padLeft(2, '0');
    return '$hour:$minute';
  }
  final period = time.hour >= 12 ? 'PM' : 'AM';
  final hour12 = time.hour % 12 == 0 ? 12 : time.hour % 12;
  return '$hour12:$minute $period';
}

String formatCountdown(Duration delta) {
  final totalMins = math.max(0, delta.inMinutes);
  final hours = totalMins ~/ 60;
  final mins = totalMins % 60;
  if (hours == 0) return '${mins}m';
  return '${hours}h ${mins}m';
}

/// Canonical YYYY-MM-DD local calendar key for offline prayer logging.
String formatDateKey(DateTime date) {
  final y = date.year.toString().padLeft(4, '0');
  final m = date.month.toString().padLeft(2, '0');
  final d = date.day.toString().padLeft(2, '0');
  return '$y-$m-$d';
}

const hijriMonthNamesEn = <String>[
  'Muharram',
  'Safar',
  "Rabi' al-Awwal",
  "Rabi' al-Thani",
  'Jumada al-Ula',
  'Jumada al-Akhirah',
  'Rajab',
  "Sha'ban",
  'Ramadan',
  'Shawwal',
  "Dhu al-Qi'dah",
  'Dhu al-Hijjah',
];

const hijriMonthNamesAr = <String>[
  'محرم',
  'صفر',
  'ربيع الأول',
  'ربيع الآخر',
  'جمادى الأولى',
  'جمادى الآخرة',
  'رجب',
  'شعبان',
  'رمضان',
  'شوال',
  'ذو القعدة',
  'ذو الحجة',
];

/// Islamic Hijri calendar date computed offline from Gregorian civil dates.
class HijriDate {
  const HijriDate({
    required this.year,
    required this.month,
    required this.day,
  });

  final int year;
  final int month; // 1..12
  final int day; // 1..30

  bool get isRamadan => month == 9;
  String get monthNameEn => hijriMonthNamesEn[month - 1];
  String get monthNameAr => hijriMonthNamesAr[month - 1];
}

/// Tabular Kuwaiti astronomical conversion supporting optional moon-sighting offset.
HijriDate gregorianToHijri(DateTime date, {int dayOffset = 0}) {
  final shifted = DateTime(date.year, date.month, date.day)
      .add(Duration(days: dayOffset.clamp(-2, 2)));
  final jd = (_julianDay(shifted.year, shifted.month, shifted.day) + 0.5).floor();
  var l = jd - 1948440 + 10632;
  final n = ((l - 1) / 10631).floor();
  l = l - 10631 * n + 354;
  final j = (((10985 - l) / 5316).floor()) * (((50 * l) / 17719).floor()) +
      ((l / 5670).floor()) * (((43 * l) / 15238).floor());
  l = l -
      (((30 - j) / 15).floor()) * (((17719 * j) / 50).floor()) -
      ((j / 16).floor()) * (((15238 * j) / 43).floor()) +
      29;
  final month = ((24 * l) / 709).floor().clamp(1, 12);
  final day = (l - ((709 * month) / 24).floor()).clamp(1, 30);
  final year = 30 * n + j - 30;
  return HijriDate(year: year, month: month, day: day);
}

