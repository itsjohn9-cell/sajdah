import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import 'store.dart';
import 'l10n.dart';
import 'tasbeeh_page.dart';
import 'auto_rakat.dart';
import 'system_bridge.dart';
import 'compass_service.dart';
import 'prayer_math.dart';
import 'prayer_qibla_page.dart';

class SijdaHome extends StatefulWidget {
  const SijdaHome({
    super.key,
    required this.store,
    this.playBeep,
    this.vibrateAlert,
    this.enterPip,
    this.initialPipMode = false,
    this.compassStream,
    this.prayerClock,
  });
  final SijdaStore store;
  final Future<void> Function()? playBeep;
  final VibrateAlertCallback? vibrateAlert;
  final Future<bool> Function()? enterPip;
  final bool initialPipMode;
  final Stream<CompassSample>? compassStream;
  final DateTime Function()? prayerClock;

  @override
  State<SijdaHome> createState() => _SijdaHomeState();
}

class _SijdaHomeState extends State<SijdaHome> {
  int _tab = 0;
  int _rakat = 0;
  int _rakatTarget = 2;
  int _manualSajdahs = 0;
  bool _countBySajdah = false;
  DateTime? _rakatStartedAt;
  String _selectedPrayer = 'Fajr';
  late bool _inPipMode = widget.initialPipMode;

  @override
  void initState() {
    super.initState();
    SystemBridge.listenPip(
      onPipChanged: (inPip) {
        if (!mounted) return;
        setState(() {
          _inPipMode = inPip;
          if (inPip) _tab = 3;
        });
      },
      onPipIncrement: () {
        triggerTasbeehIncrement(
          store: widget.store,
          playBeep: widget.playBeep,
          vibrateAlert: widget.vibrateAlert,
          context: mounted ? context : null,
        );
      },
    );
  }

  @override
  void didUpdateWidget(covariant SijdaHome oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialPipMode != widget.initialPipMode) {
      _inPipMode = widget.initialPipMode;
    }
  }

  @override
  void dispose() {
    SystemBridge.setKeepScreenOn(false);
    SystemBridge.clearListeners();
    super.dispose();
  }

  bool get _manualTargetReached =>
      _rakatTarget > 0 && _rakat >= _rakatTarget;

  void _syncKeepAwake() {
    final active = (_rakat > 0 || _manualSajdahs > 0) && !_manualTargetReached;
    SystemBridge.setKeepScreenOn(active);
  }

  void _recordManualStep() {
    if (_manualTargetReached) return;
    HapticFeedback.lightImpact();
    setState(() {
      _rakatStartedAt ??= DateTime.now();
      if (_countBySajdah) {
        if (_manualSajdahs == 0) {
          _manualSajdahs = 1;
        } else {
          _manualSajdahs = 0;
          _rakat++;
        }
      } else {
        _rakat++;
      }
    });
    _syncKeepAwake();
    if (_manualTargetReached) {
      HapticFeedback.mediumImpact();
    } else if (_countBySajdah && _manualSajdahs == 0 && _rakat == 2 && _rakatTarget > 2) {
      HapticFeedback.heavyImpact();
    } else if (!_countBySajdah && _rakat == 2 && _rakatTarget > 2) {
      HapticFeedback.heavyImpact();
    }
  }

  void _undoManualStep() {
    if (_rakat == 0 && _manualSajdahs == 0) return;
    HapticFeedback.selectionClick();
    setState(() {
      if (_countBySajdah && _manualSajdahs > 0) {
        _manualSajdahs = 0;
      } else if (_rakat > 0) {
        _rakat--;
        if (_countBySajdah) _manualSajdahs = 1;
      }
      if (_rakat == 0 && _manualSajdahs == 0) {
        _rakatStartedAt = null;
      }
    });
    _syncKeepAwake();
  }

  String _formatDuration(Duration elapsed) {
    final mins = elapsed.inMinutes.toString().padLeft(2, '0');
    final secs = (elapsed.inSeconds % 60).toString().padLeft(2, '0');
    return '$mins:$secs';
  }

  Future<void> _enterTasbeehPip() async {
    if (_tab != 3) {
      setState(() => _tab = 3);
    }
    final entered = await (widget.enterPip ?? SystemBridge.enterPip)();
    if (!entered && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Picture-in-Picture mini counter is available on supported Android devices.',
          ),
        ),
      );
    }
  }

  Future<void> _openPrivacyPolicy() async {
    final uri = Uri.parse(
      'https://itsjohn9-cell.github.io/sajdah/privacy.html',
    );
    try {
      if (await launchUrl(uri, mode: LaunchMode.externalApplication)) return;
      throw StateError('No application could open the privacy policy.');
    } catch (error, stack) {
      debugPrint('Sajdah privacy link failed: $error\n$stack');
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Could not open privacy policy'),
          content: SelectableText(
            'Open $uri in your browser, or contact fehmatics@gmail.com.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Close'),
            ),
          ],
        ),
      );
    }
  }

  Future<void> _showAboutDialog() async {
    try {
      final packageInfo = await PackageInfo.fromPlatform();
      if (!mounted) return;
      showAboutDialog(
        context: context,
        applicationName: 'Sajdah',
        applicationVersion:
            '${packageInfo.version} (${packageInfo.buildNumber})',
        children: [
          const Text(
            'A quiet companion for your daily worship.\n\n'
            'Counters and balances are saved on this device. '
            'No account or location access is needed. '
            'Experimental automatic rakat counting requests camera '
            'access only when started; frames are processed locally. '
            'Diagnostic video recording is off by default; if enabled, '
            'it stays in the page unless you download it and is never '
            'included in feedback uploads. '
            'Voice tasbeeh uses the microphone only while you explicitly '
            'start it. Audio is handled by your device or browser speech '
            'recognition service, which may process it under that provider\'s '
            'terms; Sajdah does not save or upload audio. '
            'Optional testing feedback can upload counts, placement, '
            'device details and posture-transition logs to Firebase '
            'only with your consent; it never includes camera images. '
            'Clearing app/browser data removes your records; '
            'local JSON backup and restore is available below; cloud sync is not enabled.\n\n'
            'This is a personal worship aid designed for standard Islamic prayer '
            'postures (Qiyam, Ruku, Sujud, Jalsah, and Tashahhud), not a '
            'religious ruling. Consult a qualified scholar of your tradition '
            'for jurisprudence questions.',
          ),
          TextButton(
            onPressed: _openPrivacyPolicy,
            child: Text(SijdaL10n(widget.store.language).t('readPrivacy')),
          ),
          TextButton.icon(
            onPressed: () => _showBackupRestoreDialog(context, widget.store),
            icon: const Icon(Icons.backup_outlined),
            label: Text(
              SijdaL10n(widget.store.language).t('backupRestoreBtn'),
            ),
          ),
          const SelectableText('Privacy and deletion: fehmatics@gmail.com'),
        ],
      );
    } on Exception catch (error, stack) {
      debugPrint('Sajdah app information failed: $error\n$stack');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not load app information.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.store,
      builder: (context, _) {
        final store = widget.store;
        final l10n = SijdaL10n(store.language);
        if (_inPipMode) {
          return Scaffold(
            body: SafeArea(
              child: TasbeehPage(
                store: store,
                playBeep: widget.playBeep,
                vibrateAlert: widget.vibrateAlert,
                inPipMode: true,
              ),
            ),
          );
        }
        return Scaffold(
          appBar: AppBar(
            title: Text(
              _tab == 3 ? l10n.t('tasbeehTitle') : l10n.t('appTitle'),
            ),
            centerTitle: true,
            leading: _tab == 3
                ? IconButton(
                    tooltip: l10n.t('navHome'),
                    onPressed: () => setState(() => _tab = 0),
                    icon: const Icon(Icons.arrow_back),
                  )
                : null,
            actions: [
              PopupMenuButton<String>(
                key: const Key('language-toggle-button'),
                tooltip: l10n.t('languageTooltip'),
                enabled: !store.saving,
                initialValue: store.language,
                onSelected: store.setLanguage,
                icon: const Icon(Icons.translate),
                itemBuilder: (context) => [
                  for (final code in supportedLanguages)
                    PopupMenuItem<String>(
                      value: code,
                      child: Row(
                        children: [
                          if (code == store.language)
                            const Icon(Icons.check, size: 16)
                          else
                            const SizedBox(width: 16),
                          const SizedBox(width: 8),
                          Text(languageLabels[code]!),
                        ],
                      ),
                    ),
                ],
              ),
              IconButton(
                key: const Key('theme-toggle-button'),
                tooltip: store.darkTheme
                    ? l10n.t('dayThemeTooltip')
                    : l10n.t('nightThemeTooltip'),
                onPressed: store.saving
                    ? null
                    : () => store.setDarkTheme(!store.darkTheme),
                icon: Icon(
                  store.darkTheme
                      ? Icons.light_mode_outlined
                      : Icons.dark_mode_outlined,
                ),
              ),
              if (_tab == 3)
                IconButton(
                  tooltip: l10n.t('pipTooltip'),
                  onPressed: _enterTasbeehPip,
                  icon: const Icon(Icons.picture_in_picture_alt),
                ),
              IconButton(
                tooltip: l10n.t('aboutTooltip'),
                onPressed: _showAboutDialog,
                icon: const Icon(Icons.info_outline),
              ),
            ],
          ),
          body: SafeArea(
            child: Align(
              alignment: Alignment.topCenter,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 720),
                child: Column(
                  children: [
                    if (store.error != null)
                      MaterialBanner(
                        content: Text(store.error!),
                        actions: [
                          TextButton(
                            onPressed: store.saving
                                ? null
                                : () => setState(() => _tab = 0),
                            child: Text(l10n.t('navHome')),
                          ),
                        ],
                      ),
                    Expanded(
                      child: _tab == 3
                          ? TasbeehPage(
                              store: store,
                              playBeep: widget.playBeep,
                              vibrateAlert: widget.vibrateAlert,
                              onEnterPip: _enterTasbeehPip,
                            )
                          : SingleChildScrollView(
                              padding: const EdgeInsets.all(20),
                              child: switch (_tab) {
                                0 => _home(store, l10n),
                                1 => _rakatPage(l10n),
                                2 => PrayerQiblaPage(
                                  store: store,
                                  compassStream: widget.compassStream,
                                  clock: widget.prayerClock,
                                ),
                                _ => _qaza(store, l10n),
                              },
                            ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          bottomNavigationBar: NavigationBar(
            selectedIndex: _tab,
            onDestinationSelected: (value) => setState(() => _tab = value),
            destinations: [
              NavigationDestination(
                icon: const Icon(Icons.home_outlined),
                label: l10n.t('navHome'),
              ),
              NavigationDestination(
                icon: const Icon(Icons.accessibility_new),
                label: l10n.t('navRakat'),
              ),
              NavigationDestination(
                icon: const Icon(Icons.explore_outlined),
                label: l10n.t('navPrayer'),
              ),
              NavigationDestination(
                icon: const Icon(Icons.touch_app_outlined),
                label: l10n.t('navTasbeeh'),
              ),
              NavigationDestination(
                icon: const Icon(Icons.checklist),
                label: l10n.t('navQaza'),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _heading(String title, String subtitle) => Padding(
    padding: const EdgeInsets.only(bottom: 20),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: Theme.of(context).textTheme.headlineMedium?.copyWith(
            fontWeight: FontWeight.w700,
            color: const Color(0xFF0F4C3A),
          ),
        ),
        const SizedBox(height: 6),
        Text(
          subtitle,
          style: Theme.of(context).textTheme.bodyLarge
              ?.copyWith(color: const Color(0xFF5A6B63)),
        ),
      ],
    ),
  );

  Widget _home(SijdaStore store, SijdaL10n l10n) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Container(
        margin: const EdgeInsets.only(bottom: 20),
        padding: const EdgeInsets.all(22),
        decoration: BoxDecoration(
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [Color(0xFF0F4C3A), Color(0xFF165B47)],
          ),
          borderRadius: BorderRadius.circular(20),
          boxShadow: [
            BoxShadow(
              color: const Color(0xFF0F4C3A).withValues(alpha: 0.18),
              blurRadius: 18,
              offset: const Offset(0, 6),
            ),
          ],
        ),
        child: Column(
          children: [
            const Text(
              'بِسْمِ ٱللَّٰهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ',
              textAlign: TextAlign.center,
              style: TextStyle(
                color: Color(0xFFE5C378),
                fontSize: 22,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.5,
              ),
            ),
            const SizedBox(height: 12),
            Text(
              l10n.t('heroTitle'),
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: Colors.white,
                fontSize: 18,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              l10n.t('heroSubtitle'),
              textAlign: TextAlign.center,
              style: TextStyle(
                color: Colors.white.withValues(alpha: 0.88),
                fontSize: 14,
              ),
            ),
          ],
        ),
      ),
      Card(
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFFEBE6DC), width: 1.2),
        ),
        child: Padding(
          padding: const EdgeInsets.all(22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Icon(
                    Icons.stars_rounded,
                    color: Color(0xFFC5A059),
                    size: 20,
                  ),
                  const SizedBox(width: 8),
                  Text(
                    l10n.t('journeyLabel'),
                    style: Theme.of(context).textTheme.labelLarge?.copyWith(
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1.2,
                      color: const Color(0xFF0F4C3A),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xFFFBF9F5),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: const Color(0xFFEBE6DC)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${store.prayersRemaining}',
                            style: const TextStyle(
                              fontSize: 24,
                              fontWeight: FontWeight.w800,
                              color: Color(0xFF0F4C3A),
                            ),
                          ),
                          Text(
                            l10n.t('qazaPrayersRemaining'),
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                    Container(
                      width: 1,
                      height: 38,
                      color: const Color(0xFFEBE6DC),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${store.balances['Fasts']}',
                            style: const TextStyle(
                              fontSize: 24,
                              fontWeight: FontWeight.w800,
                              color: Color(0xFFC5A059),
                            ),
                          ),
                          Text(
                            l10n.t('qazaFastsRemaining'),
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Builder(
                builder: (context) {
                  final now = (widget.prayerClock ?? DateTime.now)();
                  final hijri = gregorianToHijri(
                    now,
                    dayOffset: store.hijriOffsetDays,
                  );
                  final logged = store.loggedCountForDate(now);
                  final hijriStr = l10n.isRtl
                      ? '${hijri.day} ${hijri.monthNameAr} ${hijri.year}'
                      : '${hijri.day} ${hijri.monthNameEn} ${hijri.year} AH';
                  return Text(
                    '$hijriStr · ${l10n.t('todayPrayers')}: $logged / 5 · ${l10n.t('noPressure')}',
                    style: TextStyle(color: Colors.grey[600], fontSize: 13),
                  );
                },
              ),
            ],
          ),
        ),
      ),
      const SizedBox(height: 14),
      for (final item in [
        (
          Icons.accessibility_new,
          l10n.t('homeRakatTitle'),
          l10n.t('homeRakatSub'),
          const Color(0xFF0F4C3A),
          const Color(0xFFE8F3EE),
          1,
        ),
        (
          Icons.explore_outlined,
          l10n.t('prayerQiblaTitle'),
          l10n.t('homePrayerSub'),
          const Color(0xFF0F4C3A),
          const Color(0xFFE8F3EE),
          2,
        ),
        (
          Icons.touch_app_outlined,
          l10n.t('homeTasbeehTitle'),
          l10n.t('homeTasbeehSub'),
          const Color(0xFF0F4C3A),
          const Color(0xFFE8F3EE),
          3,
        ),
        (
          Icons.checklist,
          l10n.t('homeQazaTitle'),
          l10n.t('homeQazaSub'),
          const Color(0xFF135D49),
          const Color(0xFFE9F1EF),
          4,
        ),
      ])
        Card(
          child: ListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 16,
              vertical: 6,
            ),
            leading: CircleAvatar(
              backgroundColor: item.$5,
              radius: 22,
              child: Icon(item.$1, color: item.$4, size: 22),
            ),
            title: Text(
              item.$2,
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            subtitle: Text(item.$3),
            trailing: const Icon(Icons.arrow_forward_ios_rounded, size: 14),
            onTap: () => setState(() => _tab = item.$6),
          ),
        ),
      const SizedBox(height: 24),
      Text(
        l10n.t('doubtHeading'),
        style: Theme.of(context).textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w700,
          color: const Color(0xFF0F4C3A),
        ),
      ),
      const SizedBox(height: 6),
      Text(l10n.t('doubtSub')),
      const SizedBox(height: 10),
      Card(
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFFE2DDD3)),
        ),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                l10n.t('doubtGuidanceHeading'),
                style: const TextStyle(
                  fontWeight: FontWeight.bold,
                  fontSize: 14,
                  color: Color(0xFF0F4C3A),
                ),
              ),
              const SizedBox(height: 8),
              _tipRow(l10n.t('doubtCalmTitle'), l10n.t('doubtCalmBody')),
              _tipRow(
                l10n.t('doubtTashahhudTitle'),
                l10n.t('doubtTashahhudBody'),
              ),
              _tipRow(l10n.t('doubtSchoolTitle'), l10n.t('doubtSchoolBody')),
            ],
          ),
        ),
      ),
      const SizedBox(height: 24),
      Text(
        'Coming next',
        style: Theme.of(context).textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w700,
          color: const Color(0xFF0F4C3A),
        ),
      ),
      const SizedBox(height: 6),
      const Text('These features are planned, not active in this version.'),
      const SizedBox(height: 10),
      const Card(
        child: Padding(
          padding: EdgeInsets.all(18),
          child: Text(
            'Optional offline Dhikr & Duas library\n'
            'Zakat helper and mosque finder\n'
            'Further real-phone sensor calibration\n'
            'iOS companion build (when developer account is ready)',
            style: TextStyle(height: 1.8),
          ),
        ),
      ),
    ],
  );

  Widget _tipRow(String doubt, String solution) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: RichText(
      text: TextSpan(
        style: const TextStyle(
          fontSize: 12,
          height: 1.4,
          color: Color(0xFF2C3E35),
        ),
        children: [
          TextSpan(
            text: '$doubt ',
            style: const TextStyle(
              fontWeight: FontWeight.bold,
              color: Color(0xFF0F4C3A),
            ),
          ),
          TextSpan(text: solution),
        ],
      ),
    ),
  );

  Widget _stepPill(String title, bool active) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
    decoration: BoxDecoration(
      color: active ? const Color(0xFF0F4C3A) : Colors.white,
      borderRadius: BorderRadius.circular(8),
      border: Border.all(
        color: active ? const Color(0xFF0F4C3A) : const Color(0xFFDED8CD),
      ),
    ),
    child: Text(
      title,
      style: TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w600,
        color: active ? Colors.white : const Color(0xFF2C3E35),
      ),
    ),
  );

  Widget _stepArrow() => const Padding(
    padding: EdgeInsets.symmetric(horizontal: 4),
    child: Icon(
      Icons.arrow_forward_ios_rounded,
      size: 9,
      color: Color(0xFFC5A059),
    ),
  );

  Widget _rakatPage(SijdaL10n l10n) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      _heading(
        l10n.t('homeRakatTitle'),
        'Choose camera-assisted tracking or use the manual counter below.',
      ),
      Container(
        margin: const EdgeInsets.only(bottom: 18),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: const Color(0xFFEDE8DE).withValues(alpha: 0.5),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFE0D8CA)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: const [
                Icon(Icons.auto_awesome, size: 16, color: Color(0xFFC5A059)),
                SizedBox(width: 6),
                Expanded(
                  child: Text(
                    'NAMAZ PROSTRATION FLOW',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1.0,
                      color: Color(0xFF0F4C3A),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  _stepPill('1. Qiyam', true),
                  _stepArrow(),
                  _stepPill('2. Ruku\'', true),
                  _stepArrow(),
                  _stepPill('3. Qaumah', true),
                  _stepArrow(),
                  _stepPill('4. Sajdah 1', true),
                  _stepArrow(),
                  _stepPill('5. Jalsah', true),
                  _stepArrow(),
                  _stepPill('6. Sajdah 2', true),
                ],
              ),
            ),
          ],
        ),
      ),
      Card(
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFFC5A059), width: 1.2),
        ),
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: const Color(0xFF0F4C3A).withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Icon(
                      Icons.videocam_rounded,
                      color: Color(0xFF0F4C3A),
                      size: 24,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          l10n.t('autoCardTitle'),
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 16,
                          ),
                        ),
                        Text(
                          l10n.t('autoCardSub'),
                          style: const TextStyle(
                            fontSize: 12,
                            color: Color(0xFFC5A059),
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              const Text(
                'Opens a dedicated screen with live estimates, Misbaha beads, and Tashahhud cues. '
                'Review or report results before leaving; automatic sessions stay strictly on-device.',
                style: TextStyle(fontSize: 13, height: 1.4),
              ),
              const SizedBox(height: 10),
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                childrenPadding: const EdgeInsets.only(bottom: 8),
                leading: const Icon(
                  Icons.help_outline,
                  color: Color(0xFF0F4C3A),
                  size: 20,
                ),
                title: const Text(
                  'Placement & cues guide',
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 13,
                    color: Color(0xFF0F4C3A),
                  ),
                ),
                children: const [
                  Text(
                    '1. Flat on Mat: Lay your phone screen-up beside your forehead or near chest shadow in good room light (never under your forehead).\n'
                    '2. Misbaha Beads & Colors: Beads fill with each Sajdah. Warm Amber + double chime signals Tashahhud sitting (Rakat 2 or final Rakat).\n'
                    '3. Privacy: Camera frames never leave your phone—only momentary pose & brightness values are processed locally.',
                    style: TextStyle(fontSize: 12, height: 1.5),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              FilledButton.icon(
                key: const Key('open-automatic-rakat'),
                onPressed: () => Navigator.of(context).push<void>(
                  MaterialPageRoute(
                    builder: (routeContext) => Scaffold(
                      appBar: AppBar(
                        title: Text(l10n.t('automaticRakatTitle')),
                        actions: [
                          TextButton.icon(
                            onPressed: () {
                              Navigator.of(routeContext).pop();
                              setState(() => _tab = 3);
                            },
                            icon: const Icon(Icons.touch_app_outlined, size: 18),
                            label: const Text('Tasbeeh (34·33·33)'),
                          ),
                        ],
                      ),
                      body: SafeArea(
                        child: AutoRakat(language: widget.store.language),
                      ),
                    ),
                  ),
                ),
                icon: const Icon(Icons.videocam_outlined),
                label: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Text(l10n.t('openAutoCounter')),
                ),
              ),
            ],
          ),
        ),
      ),
      const SizedBox(height: 24),
      Text(
        l10n.t('manualCounter'),
        style: Theme.of(context).textTheme.titleLarge?.copyWith(
          fontWeight: FontWeight.w700,
          color: const Color(0xFF0F4C3A),
        ),
      ),
      const SizedBox(height: 8),
      const Text(
        'Choose a prayer or session target. The count stays while switching tabs, '
        'but resets when the app restarts. It does not update qaza balances.',
      ),
      const SizedBox(height: 12),
      Wrap(
        spacing: 8,
        runSpacing: 6,
        children: [
          for (final prayer in [
            ('Fajr', 2),
            ('Dhuhr', 4),
            ('Asr', 4),
            ('Maghrib', 3),
            ('Isha', 4),
            ('Tahajjud', 8),
            ('Open', 0),
          ])
            ChoiceChip(
              label: Text(
                prayer.$2 == 0
                    ? '${l10n.prayerName(prayer.$1)} (∞)'
                    : '${l10n.prayerName(prayer.$1)} (${prayer.$2})',
              ),
              selected: _selectedPrayer == prayer.$1 && _rakatTarget == prayer.$2,
              selectedColor: const Color(0xFFC5A059),
              labelStyle: TextStyle(
                color: _selectedPrayer == prayer.$1 && _rakatTarget == prayer.$2
                    ? const Color(0xFF0F172A)
                    : const Color(0xFF0F4C3A),
                fontWeight: FontWeight.w600,
                fontSize: 12,
              ),
              onSelected: (_rakat == 0 && _manualSajdahs == 0)
                  ? (_) => setState(() {
                      _selectedPrayer = prayer.$1;
                      _rakatTarget = prayer.$2;
                    })
                  : null,
            ),
        ],
      ),
      const SizedBox(height: 10),
      Wrap(
        spacing: 8,
        runSpacing: 6,
        children: [
          for (final target in [2, 3, 4, 8, 12])
            ChoiceChip(
              label: Text('$target rakat'),
              selected: _rakatTarget == target,
              selectedColor: const Color(0xFF0F4C3A),
              labelStyle: TextStyle(
                color: _rakatTarget == target
                    ? Colors.white
                    : const Color(0xFF0F4C3A),
                fontWeight: FontWeight.w600,
              ),
              onSelected: (_rakat == 0 && _manualSajdahs == 0)
                  ? (_) => setState(() {
                      _rakatTarget = target;
                      _selectedPrayer = target == 2
                          ? 'Fajr'
                          : target == 3
                          ? 'Maghrib'
                          : target == 4
                          ? 'Dhuhr'
                          : target == 8
                          ? 'Tahajjud'
                          : '';
                    })
                  : null,
            ),
        ],
      ),
      const SizedBox(height: 10),
      Wrap(
        spacing: 8,
        runSpacing: 6,
        children: [
          ChoiceChip(
            label: const Text('1 tap = 1 rakat'),
            selected: !_countBySajdah,
            onSelected: (_rakat == 0 && _manualSajdahs == 0)
                ? (_) => setState(() => _countBySajdah = false)
                : null,
          ),
          ChoiceChip(
            label: const Text('2 taps = 1 rakat (by Sajdah)'),
            selected: _countBySajdah,
            onSelected: (_rakat == 0 && _manualSajdahs == 0)
                ? (_) => setState(() => _countBySajdah = true)
                : null,
          ),
        ],
      ),
      const SizedBox(height: 18),
      Center(
        child: GestureDetector(
          key: const Key('manual-rakat-circle'),
          onTap: _manualTargetReached ? null : _recordManualStep,
          onLongPress: (_rakat == 0 && _manualSajdahs == 0) ? null : _undoManualStep,
          child: Container(
            width: 176,
            height: 176,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: Theme.of(context).brightness == Brightness.dark
                  ? ((_rakat == 2 && (_rakatTarget == 0 || _rakatTarget > 2))
                      ? const Color(0xFF3F2B0D)
                      : _manualTargetReached
                      ? const Color(0xFF1A3429)
                      : const Color(0xFF11221B))
                  : ((_rakat == 2 && (_rakatTarget == 0 || _rakatTarget > 2))
                      ? const Color(0xFFFEF3C7)
                      : _manualTargetReached
                      ? const Color(0xFFFDF8EC)
                      : Colors.white),
              border: Border.all(
                color: (_rakat == 2 && (_rakatTarget == 0 || _rakatTarget > 2))
                    ? const Color(0xFFD97706)
                    : Theme.of(context).brightness == Brightness.dark
                    ? const Color(0xFF4ADE80)
                    : const Color(0xFF0F4C3A),
                width: 3,
              ),
              boxShadow: [
                BoxShadow(
                  color: const Color(0xFF0F4C3A).withValues(alpha: 0.08),
                  blurRadius: 16,
                  offset: const Offset(0, 4),
                ),
              ],
            ),
            alignment: Alignment.center,
            padding: const EdgeInsets.all(14),
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    _rakatTarget == 0 ? '$_rakat' : '$_rakat / $_rakatTarget',
                    style: Theme.of(context).textTheme.displayLarge?.copyWith(
                      fontWeight: FontWeight.w800,
                      color: Theme.of(context).brightness == Brightness.dark
                          ? const Color(0xFFE8F3EE)
                          : const Color(0xFF0F4C3A),
                      fontSize: 42,
                    ),
                    semanticsLabel: _rakatTarget == 0
                        ? '$_rakat rakat recorded'
                        : '$_rakat of $_rakatTarget rakat recorded',
                  ),
                  if (_countBySajdah)
                    Text(
                      'Sajdah $_manualSajdahs / 2',
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: Color(0xFFC5A059),
                      ),
                    ),
                  if (_rakatStartedAt != null)
                    Text(
                      _formatDuration(DateTime.now().difference(_rakatStartedAt!)),
                      style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: Color(0xFF5A6B63),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
      const SizedBox(height: 6),
      Text(
        l10n.t('tapCircleHint'),
        textAlign: TextAlign.center,
        style: const TextStyle(fontSize: 12, color: Color(0xFF5A6B63)),
      ),
      const SizedBox(height: 12),
      if (_rakatTarget > 0 && _rakatTarget <= 12)
        Wrap(
          alignment: WrapAlignment.center,
          spacing: 8,
          runSpacing: 6,
          children: [
            for (var i = 0; i < _rakatTarget; i++)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: i < _rakat
                      ? const Color(0xFF0F4C3A)
                      : Colors.white,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(
                    color: (i + 1 == 2 || i + 1 == _rakatTarget)
                        ? const Color(0xFFC5A059)
                        : const Color(0xFFDED8CD),
                    width: 1.5,
                  ),
                ),
                child: Text(
                  'R${i + 1}',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: i < _rakat
                        ? Colors.white
                        : const Color(0xFF0F4C3A),
                  ),
                ),
              ),
          ],
        ),
      if (_rakat == 2 && (_rakatTarget == 0 || _rakatTarget > 2))
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Text(
            l10n.t('middleTashahhud'),
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: Color(0xFFB45309),
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      const SizedBox(height: 18),
      FilledButton.icon(
        onPressed: _manualTargetReached ? null : _recordManualStep,
        icon: const Icon(Icons.add),
        label: Padding(
          padding: const EdgeInsets.all(16),
          child: Text(
            _countBySajdah
                ? l10n.t('recordSajdah')
                : l10n.t('recordRakat'),
          ),
        ),
      ),
      if (_manualTargetReached) ...[
        const Padding(
          padding: EdgeInsets.only(top: 16),
          child: Text(
            'Session target reached. This is your manual record, '
            'not confirmation of prayer validity.',
          ),
        ),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          key: const Key('continue-to-tasbeeh'),
          onPressed: () => setState(() => _tab = 3),
          icon: const Icon(Icons.touch_app_outlined),
          label: Text(l10n.t('continueToTasbeeh')),
        ),
      ],
      const SizedBox(height: 12),
      Wrap(
        alignment: WrapAlignment.spaceEvenly,
        children: [
          TextButton.icon(
            onPressed: (_rakat == 0 && _manualSajdahs == 0) ? null : _undoManualStep,
            icon: const Icon(Icons.undo),
            label: Text(
              _countBySajdah ? l10n.t('undoStep') : l10n.t('undoRakat'),
            ),
          ),
          TextButton.icon(
            onPressed: (_rakat == 0 && _manualSajdahs == 0)
                ? null
                : () async {
                    if (await _confirm(l10n.t('resetRakatConfirm')) &&
                        mounted) {
                      setState(() {
                        _rakat = 0;
                        _manualSajdahs = 0;
                        _rakatStartedAt = null;
                      });
                      _syncKeepAwake();
                    }
                  },
            icon: const Icon(Icons.refresh),
            label: Text(l10n.t('newSession')),
          ),
        ],
      ),
      const SizedBox(height: 24),
      const Text(
        'The manual and automatic counters are separate. Camera estimates '
        'are experimental, not confirmation of prayer validity. '
        'Use the app only when it does not distract from worship.',
      ),
    ],
  );

  Widget _qaza(SijdaStore store, SijdaL10n l10n) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      _heading(l10n.t('qazaHeading'), l10n.t('qazaSubtitle')),
      const Text(
        'Track your remaining missed (qada/qaza) prayers and fasts at your own pace. '
        'This tracker is an offline personal aid; consult a scholar of your tradition '
        'regarding how missed prayers apply to your circumstances.',
      ),
      const SizedBox(height: 16),
      for (final entry in store.balances.entries)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  spacing: 16,
                  children: [
                    Text(
                      l10n.prayerName(entry.key),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    Text('${entry.value} ${l10n.t('remaining')}'),
                  ],
                ),
                const SizedBox(height: 8),
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  spacing: 12,
                  children: [
                    TextButton(
                      onPressed: store.saving
                          ? null
                          : () => _editBalance(store, entry.key, entry.value),
                      child: Text('Set ${entry.key} balance'),
                    ),
                    FilledButton.tonalIcon(
                      onPressed: store.saving || entry.value == 0
                          ? null
                          : () async {
                              if (await _confirm(
                                    'Record one ${entry.key == 'Fasts' ? 'fast' : entry.key} '
                                    'as made up?',
                                  ) &&
                                  mounted &&
                                  !store.saving) {
                                await store.setBalance(
                                  entry.key,
                                  store.balances[entry.key]! - 1,
                                );
                              }
                            },
                      icon: const Icon(Icons.check),
                      label: Text(l10n.t('madeUpOne')),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      const SizedBox(height: 16),
      Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFF0F4C3A).withValues(alpha: 0.06),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: const Color(0xFF0F4C3A).withValues(alpha: 0.15),
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 8,
              children: [
                const Icon(Icons.insights, color: Color(0xFF0F4C3A), size: 20),
                Text(
                  l10n.t('completionProjection'),
                  style: const TextStyle(
                    fontWeight: FontWeight.bold,
                    color: Color(0xFF0F4C3A),
                    fontSize: 15,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              store.prayersRemaining == 0
                  ? 'All obligatory daily prayers are up to date! Al-hamdulillah.'
                  : 'Total missed prayers: ${store.prayersRemaining}.\n'
                        '• At 1 prayer/day: ~${(store.prayersRemaining / 1).ceil()} days (~${(store.prayersRemaining / 365).toStringAsFixed(1)} years)\n'
                        '• At 5 prayers/day (1 full day set): ~${(store.prayersRemaining / 5).ceil()} days',
              style: const TextStyle(
                fontSize: 13,
                height: 1.5,
                color: Color(0xFF2C3E35),
              ),
            ),
          ],
        ),
      ),
      const SizedBox(height: 16),
      const Text(
        'Made a mistake? Use Set balance to correct it. Prayer and fast '
        'balances are separate. No women-specific or madhab settings '
        'are included in this version.',
      ),
    ],
  );

  Future<bool> _confirm(String title) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(SijdaL10n(widget.store.language).t('cancel')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(SijdaL10n(widget.store.language).t('confirm')),
            ),
          ],
        ),
      ) ??
      false;

  Future<void> _editBalance(SijdaStore store, String name, int current) async {
    final value = await showDialog<int>(
      context: context,
      builder: (context) => _BalanceDialog(
        name: name,
        current: current,
        l10n: SijdaL10n(store.language),
      ),
    );
    if (value != null && mounted && !store.saving) {
      await store.setBalance(name, value);
    }
  }

  Future<void> _showBackupRestoreDialog(
    BuildContext context,
    SijdaStore store,
  ) async {
    final l10n = SijdaL10n(store.language);
    final jsonExport = store.exportJson();
    final importController = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        title: Text(l10n.t('backupTitle')),
        content: SizedBox(
          width: double.maxFinite,
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'Your counts are stored privately on this device. You can copy this JSON backup or paste a previous backup to restore.',
                  style: TextStyle(fontSize: 13),
                ),
                const SizedBox(height: 14),
                const Text(
                  'Current Backup (Copy to save):',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                ),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF0ECE4),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: SelectableText(
                    jsonExport,
                    style: const TextStyle(
                      fontFamily: 'monospace',
                      fontSize: 11,
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                ElevatedButton.icon(
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: jsonExport));
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('Backup JSON copied to clipboard!'),
                      ),
                    );
                  },
                  icon: const Icon(Icons.copy, size: 16),
                  label: Text(l10n.t('copyBackupBtn')),
                ),
                const Divider(height: 32),
                const Text(
                  'Restore from Backup (Paste JSON):',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                ),
                const SizedBox(height: 6),
                TextField(
                  controller: importController,
                  maxLines: 4,
                  style: const TextStyle(fontFamily: 'monospace', fontSize: 11),
                  decoration: const InputDecoration(
                    border: OutlineInputBorder(),
                    hintText: 'Paste valid Sajdah JSON backup here...',
                  ),
                ),
                const SizedBox(height: 8),
                FilledButton.icon(
                  onPressed: () async {
                    final text = importController.text.trim();
                    if (text.isEmpty) return;
                    try {
                      final success = await store.importJson(text);
                      if (dialogCtx.mounted) Navigator.pop(dialogCtx);
                      if (context.mounted) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(
                            content: Text(
                              success
                                  ? 'Backup successfully restored!'
                                  : 'Could not restore backup.',
                            ),
                          ),
                        );
                      }
                    } catch (e) {
                      if (context.mounted) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(content: Text('Restore failed: $e')),
                        );
                      }
                    }
                  },
                  icon: const Icon(Icons.restore, size: 16),
                  label: Text(l10n.t('restoreBackupBtn')),
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx),
            child: Text(l10n.t('close')),
          ),
        ],
      ),
    );
    importController.dispose();
  }
}

class _BalanceDialog extends StatefulWidget {
  const _BalanceDialog({
    required this.name,
    required this.current,
    required this.l10n,
  });
  final String name;
  final int current;
  final SijdaL10n l10n;

  @override
  State<_BalanceDialog> createState() => _BalanceDialogState();
}

class _BalanceDialogState extends State<_BalanceDialog> {
  late final _controller = TextEditingController(text: '${widget.current}');
  final _formKey = GlobalKey<FormState>();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text('${widget.l10n.prayerName(widget.name)} ${widget.l10n.t('remaining')}'),
    content: Form(
      key: _formKey,
      child: TextFormField(
        controller: _controller,
        autofocus: true,
        keyboardType: TextInputType.number,
        decoration: InputDecoration(
          labelText: widget.l10n.t('remainingBalance'),
        ),
        validator: (text) {
          final number = int.tryParse(text?.trim() ?? '');
          if (number == null || number < 0 || number > 1000000) {
            return 'Enter a whole number from 0 to 1,000,000.';
          }
          return null;
        },
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(widget.l10n.t('cancel')),
      ),
      FilledButton(
        onPressed: () {
          if (_formKey.currentState!.validate()) {
            Navigator.pop(context, int.parse(_controller.text.trim()));
          }
        },
        child: Text(widget.l10n.t('saveBalance')),
      ),
    ],
  );
}
