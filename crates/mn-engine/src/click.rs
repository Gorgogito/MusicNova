//! Sonido del metrónomo: golpes sintetizados una sola vez al arrancar el motor.

/// Duración del golpe de metrónomo.
const CLICK_SECONDS: f32 = 0.035;

/// Timbre del metrónomo.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ClickSound {
    /// Pitido corto.
    #[default]
    Click,
    /// Bloque de madera.
    Wood,
    /// Charles cerrado (ruido filtrado).
    Hat,
}

impl ClickSound {
    fn index(self) -> usize {
        match self {
            Self::Click => 0,
            Self::Wood => 1,
            Self::Hat => 2,
        }
    }
}

/// Golpes (acento, normal, subdivisión) de cada timbre, listos para sonar sin reservar memoria.
pub struct Clicks {
    banks: [[Vec<f32>; 3]; 3],
    sound: usize,
    pub chirp: Vec<f32>,
}

impl Clicks {
    pub fn new(sample_rate: u32) -> Self {
        let r = sample_rate;
        let click = [synth(r, 1760.0, 0.9), synth(r, 1320.0, 0.6), synth(r, 990.0, 0.4)];
        let wood = [wood(r, 1500.0, 0.9), wood(r, 1000.0, 0.7), wood(r, 760.0, 0.5)];
        let hat = [hat(r, 0.022, 0.8), hat(r, 0.016, 0.55), hat(r, 0.009, 0.4)];
        Self { banks: [click, wood, hat], sound: 0, chirp: chirp(sample_rate) }
    }

    pub fn set_sound(&mut self, sound: ClickSound) {
        self.sound = sound.index();
    }

    pub fn accent(&self) -> &[f32] {
        &self.banks[self.sound][0]
    }

    pub fn normal(&self) -> &[f32] {
        &self.banks[self.sound][1]
    }

    pub fn sub(&self) -> &[f32] {
        &self.banks[self.sound][2]
    }
}

/// Seno con ataque corto y caída exponencial: suena nítido sin clics de borde.
fn synth(sample_rate: u32, hz: f32, gain: f32) -> Vec<f32> {
    let n = (sample_rate as f32 * CLICK_SECONDS) as usize;
    let attack = (sample_rate as f32 * 0.001) as usize;
    (0..n)
        .map(|i| {
            let t = i as f32 / sample_rate as f32;
            let env = if i < attack { i as f32 / attack as f32 } else { (-t / 0.008).exp() };
            (2.0 * std::f32::consts::PI * hz * t).sin() * env * gain
        })
        .collect()
}

/// Bloque de madera: dos parciales inarmónicos con caída rápida.
fn wood(sample_rate: u32, hz: f32, gain: f32) -> Vec<f32> {
    let n = (sample_rate as f32 * CLICK_SECONDS) as usize;
    let attack = (sample_rate as f32 * 0.0005) as usize;
    (0..n)
        .map(|i| {
            let t = i as f32 / sample_rate as f32;
            let env = if i < attack { i as f32 / attack as f32 } else { (-t / 0.006).exp() };
            let tone = (std::f32::consts::TAU * hz * t).sin() + 0.5 * (std::f32::consts::TAU * hz * 2.76 * t).sin();
            tone * env * gain * 0.7
        })
        .collect()
}

/// Charles cerrado: ruido determinista pasado por un derivador (realza los agudos) y caída exponencial.
fn hat(sample_rate: u32, decay: f32, gain: f32) -> Vec<f32> {
    let n = (sample_rate as f32 * CLICK_SECONDS) as usize;
    let mut state = 0x2545_F491u32;
    let mut prev = 0.0f32;
    (0..n)
        .map(|i| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = (state >> 8) as f32 / (1u32 << 23) as f32 - 1.0;
            let high = noise - prev;
            prev = noise;
            let t = i as f32 / sample_rate as f32;
            let env = if i < 8 { i as f32 / 8.0 } else { (-t / decay).exp() };
            high * 0.5 * env * gain
        })
        .collect()
}

/// Barrido de 400 Hz a 8 kHz en 12 ms para medir la latencia: su
/// autocorrelación tiene un único pico estrecho, así que su llegada se localiza
/// con precisión de muestra incluso tras pasar por altavoz y micrófono.
pub fn chirp(sample_rate: u32) -> Vec<f32> {
    let (f0, f1, dur) = (400.0f64, 8000.0f64, 0.012f64);
    let n = (sample_rate as f64 * dur) as usize;
    let k = (f1 - f0) / dur;
    (0..n)
        .map(|i| {
            let t = i as f64 / sample_rate as f64;
            // Ventana de Hann para que no haya bordes abruptos.
            let w = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / (n - 1) as f64).cos();
            ((std::f64::consts::TAU * (f0 * t + 0.5 * k * t * t)).sin() * w * 0.8) as f32
        })
        .collect()
}
