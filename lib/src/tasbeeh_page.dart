import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:speech_to_text/speech_recognition_result.dart';
import 'package:speech_to_text/speech_to_text.dart';

import 'store.dart';
import 'l10n.dart';
import 'beep_sound.dart';
import 'system_bridge.dart';

const sajdaEmerald = Color(0xFF0F4C3A);
const sajdaEmeraldLight = Color(0xFF165B47);
const sajdaGold = Color(0xFFC5A059);
const _ink = Color(0xFF1B2A24);

typedef VibrateAlertCallback = Future<void> Function({bool complete});

Future<void> triggerTasbeehIncrement({
  required SijdaStore store,
  Future<void> Function()? playBeep,
  VibrateAlertCallback? vibrateAlert,
  BuildContext? context,
}) async {
  if (store.saving) return;
  HapticFeedback.lightImpact();
  final previousCount = store.activeCount;
  final beep = await store.incrementTasbeeh();
  if (!beep && store.activeCount == previousCount) return;

  final isComplete = store.mode == TasbeehMode.guided && store.guidedComplete;
  if (beep || (store.vibrationBeep && store.isAlertMilestone(store.activeCount))) {
    if (store.vibrationBeep) {
      unawaited(
        (vibrateAlert ?? SystemBridge.vibrateAlert)(complete: isComplete),
      );
    }
    if (beep) {
      try {
        await (playBeep ?? BeepSound.play)();
      } on Exception catch (exception) {
        debugPrint('Sijda beep playback failed: $exception');
        if (context != null && context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'Count saved, but the beep could not play. Check audio permissions and volume.',
              ),
            ),
          );
        }
      }
    }
  }
}

class TasbeehPage extends StatefulWidget {
  const TasbeehPage({
    super.key,
    required this.store,
    this.playBeep,
    this.vibrateAlert,
    this.onEnterPip,
    this.inPipMode = false,
  });
  final SijdaStore store;
  final Future<void> Function()? playBeep;
  final VibrateAlertCallback? vibrateAlert;
  final VoidCallback? onEnterPip;
  final bool inPipMode;

  @override
  State<TasbeehPage> createState() => _TasbeehPageState();
}

class _TasbeehPageState extends State<TasbeehPage> {
  final SpeechToText _speech = SpeechToText();
  bool _speechEnabled = false;
  bool _initializingSpeech = false;
  bool _isListening = false;
  bool _pulse = false;
  DateTime? _lastHeardTime;

  Future<void> _initSpeech() async {
    if (_initializingSpeech) return;
    _initializingSpeech = true;
    try {
      _speechEnabled = await _speech.initialize(
        onError: (val) {
          debugPrint('Speech error: $val');
          if (mounted && _isListening) {
            _restartListening();
          }
        },
        onStatus: (val) {
          debugPrint('Speech status: $val');
          if (val == 'done' && _isListening && mounted) {
            _restartListening();
          }
        },
      );
      if (mounted) setState(() {});
    } catch (e) {
      debugPrint('Speech recognition initialization error: $e');
    } finally {
      _initializingSpeech = false;
    }
  }

  void _restartListening() {
    if (!_isListening) return;
    Future.delayed(const Duration(milliseconds: 300), () {
      if (mounted && _isListening) {
        _startListening();
      }
    });
  }

  Future<void> _toggleListening() async {
    if (_initializingSpeech) return;
    if (_isListening) {
      await _stopListening();
    } else {
      if (!_speechEnabled) {
        await _initSpeech();
      }
      if (_speechEnabled) {
        await _startListening();
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Microphone access or speech service is unavailable.',
            ),
          ),
        );
      }
    }
  }

  Future<void> _startListening() async {
    try {
      await _speech.listen(
        onResult: _onSpeechResult,
        listenOptions: SpeechListenOptions(
          partialResults: true,
          cancelOnError: false,
          listenFor: const Duration(seconds: 30),
          pauseFor: const Duration(seconds: 3),
        ),
      );
      if (mounted) setState(() => _isListening = true);
    } catch (e) {
      debugPrint('Error starting speech recognition: $e');
    }
  }

  Future<void> _stopListening() async {
    try {
      await _speech.stop();
    } catch (_) {}
    if (mounted) {
      setState(() => _isListening = false);
    }
  }

  void _onSpeechResult(SpeechRecognitionResult result) {
    if (!mounted || widget.store.saving) return;
    final words = result.recognizedWords.toLowerCase().trim();
    if (words.isEmpty) return;

    final now = DateTime.now();
    // 600ms debounce between speech counts to prevent double counting
    if (_lastHeardTime != null &&
        now.difference(_lastHeardTime!).inMilliseconds < 650) {
      return;
    }

    final store = widget.store;
    final guided = store.mode == TasbeehMode.guided;

    bool matched = false;

    if (guided) {
      final stage = store.stageIndex;
      if (stage == 0) {
        // Allahu Akbar / الله أكبر
        if (words.contains('akbar') ||
            words.contains('akber') ||
            words.contains('allahu') ||
            words.contains('الله') ||
            words.contains('أكبر')) {
          matched = true;
        }
      } else if (stage == 1) {
        // Alhamdulillah / الحمد لله
        if (words.contains('hamd') ||
            words.contains('lillah') ||
            words.contains('alhamd') ||
            words.contains('الحمد') ||
            words.contains('لله')) {
          matched = true;
        }
      } else {
        // SubhanAllah / سبحان الله
        if (words.contains('subhan') ||
            words.contains('sobhan') ||
            words.contains('سبحان') ||
            words.contains('الله')) {
          matched = true;
        }
      }
    } else {
      // Free count: any detected speech phrase counts
      matched = true;
    }

    if (matched) {
      _lastHeardTime = now;
      _increment(context);
    }
  }

  @override
  void dispose() {
    _speech.stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    final l10n = SijdaL10n(store.language);
    final guided = store.mode == TasbeehMode.guided;
    final complete = guided && store.guidedComplete;
    final enabled = !store.saving && !complete;

    if (widget.inPipMode) {
      return _buildPipView(context, store, guided, complete, enabled);
    }

    final isDark = Theme.of(context).brightness == Brightness.dark;
    final bg = isDark ? const Color(0xFF0A1410) : const Color(0xFFFBF9F5);
    final cardSurface = isDark ? const Color(0xFF11221B) : Colors.white;
    final textPrimary = isDark ? const Color(0xFFE8F3EE) : _ink;
    final emeraldAccent = isDark ? const Color(0xFF4ADE80) : sajdaEmerald;

    return ColoredBox(
      color: bg,
      child: LayoutBuilder(
        builder: (context, constraints) => SingleChildScrollView(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: constraints.maxHeight),
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SegmentedButton<TasbeehMode>(
                    style: SegmentedButton.styleFrom(
                      foregroundColor: const Color(0xFF5A6B63),
                      selectedForegroundColor: Colors.white,
                      selectedBackgroundColor: sajdaEmerald,
                      backgroundColor: const Color(0xFFEDE8DE),
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      side: BorderSide.none,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(14),
                      ),
                    ),
                    showSelectedIcon: false,
                    segments: [
                      ButtonSegment(
                        value: TasbeehMode.guided,
                        label: Text(
                          l10n.t('guidedTasbeeh'),
                          style: const TextStyle(fontWeight: FontWeight.w600),
                          textAlign: TextAlign.center,
                        ),
                      ),
                      ButtonSegment(
                        value: TasbeehMode.free,
                        label: Text(
                          l10n.t('freeCount'),
                          style: const TextStyle(fontWeight: FontWeight.w600),
                          textAlign: TextAlign.center,
                        ),
                      ),
                    ],
                    selected: {store.mode},
                    onSelectionChanged: store.saving
                        ? null
                        : (value) => store.setMode(value.single),
                  ),
                  const SizedBox(height: 12),
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 8,
                    runSpacing: 4,
                    children: [
                      // Voice Listening Mode Toggle Button
                      FilledButton.tonalIcon(
                        style: FilledButton.styleFrom(
                          backgroundColor: _isListening
                              ? Colors.red.withValues(alpha: 0.12)
                              : const Color(0xFFEDE8DE),
                          foregroundColor: _isListening
                              ? Colors.red
                              : sajdaEmerald,
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 8,
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(20),
                          ),
                        ),
                        onPressed: enabled ? _toggleListening : null,
                        icon: Icon(
                          _isListening ? Icons.mic : Icons.mic_none,
                          size: 18,
                        ),
                        label: Text(
                          _isListening
                              ? l10n.t('listening')
                              : l10n.t('voiceMode'),
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            fontSize: 13,
                          ),
                        ),
                      ),
                      TextButton.icon(
                        onPressed: store.saving
                            ? null
                            : () => _settings(context),
                        icon: Icon(
                          guided
                              ? (store.guidedBeep
                                    ? Icons.notifications_active
                                    : Icons.volume_off)
                              : (store.freeBeepMode == FreeBeepMode.off
                                    ? Icons.volume_off
                                    : Icons.notifications_active),
                          size: 18,
                        ),
                        label: Text(
                          guided
                              ? '${l10n.t('stageBeepsLabel')}: ${store.guidedBeep ? 'on' : 'off'}'
                              : switch (store.freeBeepMode) {
                                  FreeBeepMode.off => l10n.t('beepOff'),
                                  FreeBeepMode.once =>
                                    'Beep at ${store.freeBeepInterval}',
                                  FreeBeepMode.every =>
                                    'Beep every ${store.freeBeepInterval}',
                                },
                          style: const TextStyle(fontSize: 13),
                        ),
                      ),
                      if (widget.onEnterPip != null)
                        IconButton(
                          key: const Key('tasbeeh-pip-button'),
                          tooltip: 'Mini view (Picture-in-Picture)',
                          onPressed: widget.onEnterPip,
                          icon: const Icon(
                            Icons.picture_in_picture_alt,
                            color: sajdaEmerald,
                          ),
                        ),
                    ],
                  ),
                  if (_isListening)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: sajdaEmerald.withValues(alpha: 0.08),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: sajdaEmerald.withValues(alpha: 0.2),
                          ),
                        ),
                        child: Row(
                          children: [
                            const SizedBox(
                              width: 12,
                              height: 12,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: sajdaEmerald,
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                guided
                                    ? 'Listening for "${store.dhikr}"...'
                                    : 'Listening for any dhikr...',
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: sajdaEmerald,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  const SizedBox(height: 16),
                  Semantics(
                    button: true,
                    enabled: enabled,
                    label: guided
                        ? '${store.dhikr}, ${store.stageCount} of '
                              '${store.stageTarget}. ${store.guidedCount} of 100 total. '
                              '${complete ? 'Sequence complete' : 'Tap to count'}'
                        : '${store.tasbeeh}. Tap to count',
                    child: InkWell(
                      key: const Key('tasbeeh-count-area'),
                      onTap: enabled ? () => _increment(context) : null,
                      borderRadius: BorderRadius.circular(20),
                      excludeFromSemantics: true,
                      child: ConstrainedBox(
                        constraints: BoxConstraints(
                          minHeight: math.max(300, constraints.maxHeight - 250),
                        ),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            AnimatedScale(
                              scale: _pulse ? 1.04 : 1.0,
                              duration: const Duration(milliseconds: 85),
                              onEnd: () {
                                if (_pulse && mounted) {
                                  setState(() => _pulse = false);
                                }
                              },
                              child: SizedBox(
                                width: math.min(280, constraints.maxWidth - 64),
                                height: math.min(280, constraints.maxWidth - 64),
                                child: DecoratedBox(
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: cardSurface,
                                    border: Border.all(
                                      color: sajdaGold,
                                      width: 3.5,
                                    ),
                                    boxShadow: [
                                      BoxShadow(
                                        color: sajdaEmerald.withValues(
                                          alpha: 0.08,
                                        ),
                                        blurRadius: 20,
                                        offset: const Offset(0, 6),
                                      ),
                                    ],
                                  ),
                                  child: Padding(
                                    padding: const EdgeInsets.all(24),
                                    child: Column(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      children: [
                                        FittedBox(
                                          fit: BoxFit.scaleDown,
                                          child: Text(
                                            '${guided ? store.stageCount : store.tasbeeh}',
                                            style: TextStyle(
                                              fontSize: 64,
                                              fontWeight: FontWeight.w600,
                                              color: textPrimary,
                                            ),
                                          ),
                                        ),
                                        if (guided)
                                          Flexible(
                                            child: FittedBox(
                                              fit: BoxFit.scaleDown,
                                              child: Text(
                                                store.arabicDhikr,
                                                textDirection: TextDirection.rtl,
                                                style: TextStyle(
                                                  fontSize: 36,
                                                  fontWeight: FontWeight.w600,
                                                  color: emeraldAccent,
                                                ),
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(height: 20),
                            Text(
                              complete
                                  ? l10n.t('sequenceComplete')
                                  : _isListening
                                  ? l10n.t('speakOrTap')
                                  : l10n.t('tapToIncrease'),
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                color: _isListening
                                    ? emeraldAccent
                                    : isDark
                                    ? const Color(0xFFE5C378)
                                    : const Color(0xFF9A522A),
                                fontStyle: FontStyle.italic,
                                fontWeight: _isListening
                                    ? FontWeight.bold
                                    : FontWeight.normal,
                                fontSize: 16,
                              ),
                            ),
                            const SizedBox(height: 12),
                            Text(
                              guided
                                  ? (store.language == 'en'
                                        ? 'Tasbih al-Zahra (34·33·33)\n'
                                              '${store.dhikr} · ${store.stageCount}/${store.stageTarget} · ${store.guidedCount}/100 total'
                                        : '${l10n.dhikrName(store.stageIndex)} · ${store.stageCount}/${store.stageTarget} · ${store.guidedCount}/100')
                                  : l10n.t('freeCountTarget'),
                              textAlign: TextAlign.center,
                              style: TextStyle(color: textPrimary, height: 1.5),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 24),
                  Row(
                    children: [
                      Expanded(
                        child: FilledButton.icon(
                          style: FilledButton.styleFrom(
                            backgroundColor: sajdaEmerald,
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(vertical: 18),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                          onPressed: store.saving || store.activeCount == 0
                              ? null
                              : store.undoTasbeeh,
                          icon: const Icon(Icons.remove_circle_outline),
                          label: Text(l10n.t('minus1')),
                        ),
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: sajdaEmerald,
                            side: const BorderSide(
                              color: sajdaEmerald,
                              width: 1.5,
                            ),
                            padding: const EdgeInsets.symmetric(vertical: 18),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                          onPressed: store.saving || store.activeCount == 0
                              ? null
                              : () => _reset(context),
                          icon: const Icon(Icons.restart_alt),
                          label: Text(l10n.t('reset')),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(
                    l10n.t('progressSavedNote'),
                    textAlign: TextAlign.center,
                    style: const TextStyle(fontSize: 12, color: _ink),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildPipView(
    BuildContext context,
    SijdaStore store,
    bool guided,
    bool complete,
    bool enabled,
  ) {
    return ColoredBox(
      key: const Key('tasbeeh-pip-view'),
      color: sajdaEmerald,
      child: InkWell(
        key: const Key('tasbeeh-pip-tap-area'),
        onTap: enabled ? () => _increment(context) : null,
        child: Padding(
          padding: const EdgeInsets.all(10),
          child: Center(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (guided)
                  Flexible(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        store.arabicDhikr,
                        textDirection: TextDirection.rtl,
                        style: const TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.w700,
                          color: Color(0xFFE5C378),
                        ),
                      ),
                    ),
                  ),
                Flexible(
                  flex: 2,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      '${guided ? store.stageCount : store.tasbeeh}',
                      style: const TextStyle(
                        fontSize: 52,
                        fontWeight: FontWeight.w800,
                        color: Colors.white,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 2),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    complete
                        ? 'Sequence complete'
                        : guided
                        ? '${store.dhikr} · ${store.stageCount}/${store.stageTarget} (${store.guidedCount}/100)'
                        : 'Free count · ${store.tasbeeh}',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: Colors.white.withValues(alpha: 0.9),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _increment(BuildContext context) async {
    if (mounted) setState(() => _pulse = true);
    await triggerTasbeehIncrement(
      store: widget.store,
      playBeep: widget.playBeep,
      vibrateAlert: widget.vibrateAlert,
      context: context,
    );
  }

  Future<void> _settings(BuildContext context) async {
    final settings =
        await showDialog<
          ({bool guided, bool vibration, FreeBeepMode mode, int interval})
        >(
          context: context,
          builder: (context) => _BeepSettings(store: widget.store),
        );
    if (settings != null && context.mounted) {
      await widget.store.setBeepSettings(
        guided: settings.guided,
        vibration: settings.vibration,
        freeMode: settings.mode,
        interval: settings.interval,
      );
    }
  }

  Future<void> _reset(BuildContext context) async {
    final l10n = SijdaL10n(widget.store.language);
    final confirm =
        await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: Text(l10n.t('resetCounterTitle')),
            content: Text(
              widget.store.mode == TasbeehMode.guided
                  ? 'This resets the guided tasbeeh back to the start.'
                  : 'This resets the free count back to zero.',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: Text(l10n.t('cancel')),
              ),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: sajdaEmerald),
                onPressed: () => Navigator.pop(context, true),
                child: Text(l10n.t('confirm')),
              ),
            ],
          ),
        ) ??
        false;
    if (confirm && context.mounted) {
      await widget.store.resetTasbeeh();
    }
  }
}

class _BeepSettings extends StatefulWidget {
  const _BeepSettings({required this.store});
  final SijdaStore store;

  @override
  State<_BeepSettings> createState() => _BeepSettingsState();
}

class _BeepSettingsState extends State<_BeepSettings> {
  final _form = GlobalKey<FormState>();
  late bool _guided = widget.store.guidedBeep;
  late bool _vibration = widget.store.vibrationBeep;
  late FreeBeepMode _mode = widget.store.freeBeepMode;
  late final _interval = TextEditingController(
    text: widget.store.freeBeepInterval.toString(),
  );

  @override
  void dispose() {
    _interval.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = SijdaL10n(widget.store.language);
    return AlertDialog(
    title: Text(l10n.t('beepSettingsTitle')),
    content: Form(
      key: _form,
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Guided-stage beeps'),
              subtitle: const Text(
                'Beep after 34 Allahu Akbar, 33 Alhamdulillah and 33 SubhanAllah.',
              ),
              value: _guided,
              onChanged: (value) => setState(() => _guided = value),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Strong vibration beeps'),
              subtitle: const Text(
                'Multi-pulse vibration rhythm at milestones — works even when volume is 0.',
              ),
              value: _vibration,
              onChanged: (value) => setState(() => _vibration = value),
            ),
            DropdownButtonFormField<FreeBeepMode>(
              initialValue: _mode,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Free-count beep'),
              items: const [
                DropdownMenuItem(value: FreeBeepMode.off, child: Text('Off')),
                DropdownMenuItem(
                  value: FreeBeepMode.once,
                  child: Text('Once at count'),
                ),
                DropdownMenuItem(
                  value: FreeBeepMode.every,
                  child: Text('Every interval'),
                ),
              ],
              onChanged: (value) {
                if (value != null) setState(() => _mode = value);
              },
            ),
            const SizedBox(height: 16),
            TextFormField(
              controller: _interval,
              enabled: _mode != FreeBeepMode.off,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Count / interval'),
              validator: (value) {
                if (_mode == FreeBeepMode.off) return null;
                final number = int.tryParse(value?.trim() ?? '');
                return number == null || number < 1 || number > 1000000
                    ? 'Enter a whole number from 1 to 1,000,000.'
                    : null;
              },
            ),
            const SizedBox(height: 16),
            const Text(
              'Beeping repeats if you undo and reach the count again. '
              'Changing settings does not beep for past counts. '
              'Sound depends on device volume and browser audio permissions.',
            ),
          ],
        ),
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(l10n.t('cancel')),
      ),
      FilledButton(
        style: FilledButton.styleFrom(backgroundColor: sajdaEmerald),
        onPressed: () {
          if (_form.currentState!.validate()) {
            Navigator.pop(context, (
              guided: _guided,
              vibration: _vibration,
              mode: _mode,
              interval: _mode == FreeBeepMode.off
                  ? widget.store.freeBeepInterval
                  : int.parse(_interval.text.trim()),
            ));
          }
        },
        child: Text(l10n.t('saveSettings')),
      ),
    ],
  );
  }
}
