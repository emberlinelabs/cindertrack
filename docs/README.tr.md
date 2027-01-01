<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · Türkçe · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Tiếng Việt](README.vi.md)

**Tüm kodlama ajanlarınız rayında kalsın.** Onlara bir görev verin. Kanıtıyla geri alın.

CinderTrack; Claude Code, Codex ve diğer kodlama ajanlarını kendi bilgisayarınızda çalıştırır ve tek bir uygulamada bir araya getirir: tarayıcıda, masaüstünde ve telefonunuzda. Zaten kullandığınız ajanlarla ve aboneliklerle çalışır. Ücretsiz ve açık kaynaklıdır, hesap istemez.

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[Bunlar ve 16 tane daha](#birlikte-çalıştığı-ajanlar)

> [!IMPORTANT]
> ### Bu uygulamanın tamamı vibe coding ile yazıldı
> Kodu yapay zekâ ajanları yazdı, ne yapacaklarını bir insan söyledi. Pürüzler olacaktır. Bir şey bozulursa, tuhaf görünürse veya eksikse, ne kadar küçük olursa olsun **[çekinmeden issue açın](https://github.com/emberlinelabs/cindertrack/issues)**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="Claude ile bir sohbet: beş alt ajan aynı anda çalışıyor, her birinin logosu ve o an ne yaptığı görünüyor. Yanında Codex’in alt ajanı açık: yüz istek 12 satır okuyor, önceden 1.200 satırdı.">
</picture>

[**İki dakikada başlayın**](#başlangıç) · [Kılavuzlar](guide/README.md) · [Önce bilmeniz gerekenler](#önce-bilmeniz-gerekenler)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="Filmi oynatın, 28 saniye: havaalanındaki gibi bir tabelada 22 kodlama ajanı sıralanıyor. Bunlardan on tanesi birer görev üzerinde çalışıyor, biri soru sorup yanıtını telefondan alıyor ve on görevin tümü main dalına alınıyor."></picture></a>

## Burada farklı olan ne

### "Bitti" demek kanıt ister

Bir ajan bittiğini söyleyip geçemez. Testleriniz veya bir ölçüm gibi bir komut gösterir ve **CinderTrack o komutu kendisi çalıştırır**. Neyin geçtiğini, kimin incelediğini ve neyi kimsenin kontrol etmediğini görürsünüz. Sonrasında bir dosya değişirse kanıt geçerliliğini yitirir ve ajan işe geri döner.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="Bilgisayarda ve telefonda CinderTrack. Bilgisayarda bir görev hazır: 3 test geçti, hata bulunmadı, çalışan uygulamada denenmedi ve commit edip push'layan bir düğme var. Telefonda bir ajan üç resimden hangisini kullanacağını soruyor.">
</picture>

### Bir akşamlık iş tek basışla alınır

Birkaç ajanı aynı anda, her birini kendi klasöründe çalıştırın. Hazır olduklarında tek basış hepsini sırayla `main` dalına alır; her biri öncekinin üzerinde test edilir. Başarısız olan yalnızca kendini durdurur. Bunun için ancak bir çakışma veya başarısız bir test varsa ajan çağrılır, yoksa hiç token harcanmaz.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Tüm projelerin tüm görevleri. Üçü hazır ve bir düğme üçünü de alıyor: sırayla, her biri öncekinin üzerinde test edilerek.">
</picture>

### Tek sohbette beş ajan

Alt ajan isteyin: ilk resimde Claude; Codex, Antigravity, OpenCode, Pi ve bir Claude’a daha iş veriyor. Her birini sohbetin yanında açın ya da yalnızca onu durdurun.

### Sohbet ve ajanın kendi terminali birdir

Sohbetin yanında ajanın kendi terminalini açın: aynı konuşmadır. Hangi tarafta yazarsanız yazın ya da bir soruyu yanıtlayın, ikisinde de görünür. Claude Code, Codex, OpenCode ve Antigravity ile çalışır, Windows'ta çalışmaz.

### Siz ve ajanlarınız için tek tarayıcı

Uygulamanın içinde bir tarayıcı var, telefonda da. Ajanlar için açın; değiştirdikleri sayfayı açar, bakar, basar ve yazarlar, siz de izlersiniz. İstediğiniz an devralın.

### Ajanlar, söylemesi zor olanı çizer

Bir grafik, tablo, form ya da küçük bir sayfa doğrudan sohbette durur. İçindeki bir düğmeye basın, ajanın haberi olur.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="Claude'un bir pazar gününün grafiğini çizdiği sohbet. Yanında, uygulamanın tarayıcısında, az önce değiştirdiği sayfa ve devralmak için bir düğme.">
</picture>

### Telefonunuz yeter

Olanı biteni okuyun, bir soruyu yanıtlayın, bir resim seçin, bir komuta izin verin, bir görevi alın. Telefon bilgisayarınıza [Tailscale](https://tailscale.com) ile, yani size ait özel bir ağ üzerinden ulaşır; arada bize ait bir sunucu yoktur. Ya da onu internete veya evdeki Wi-Fi ağınıza açın.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Üç telefon: karar bekleyenlerin en üstte olduğu sohbet listesi, kanıtı ve onu alan düğmesiyle bir görev ve aralarından seçilecek resimlerle bir soru.">
</picture>

### Bir çit ve bir üst sınır

"Evet"e basmaktan yoruldunuz mu? Ajanı **Çit içinde** çalıştırın. macOS ve Linux'ta sisteminizin kendisi yalnızca kendi klasörüne yazmasına izin verir ve anahtarlarınızı ondan uzak tutar, bu yüzden sormasına gerek kalmaz. Ağ açık kalır.

Bir göreve haftalık kotanızdan bir pay verin, örneğin %5. Pay bitince ajan durur ve size sorar, haftanın geri kalanı yine sizindir. Şimdilik bu Claude ile çalışır.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Solda bir ajanın kendi başına neler yapabileceği seçiliyor, Çit içinde ayarlı. Sağda haftanın %5'i olan sınırını doldurmuş ve daha fazlasını kullanıp kullanamayacağını soran bir görev.">
</picture>

### Ve bekleyeceğiniz şeyler

- Uygulamayı kapatın, ajanlar sıralarını bitirir
- Sohbetin yanında değişiklikler, commit'ler ve pull request'ler
- Zamanlamalar, SSH üzerinden diğer bilgisayarlarınız, bir API
- Bir komut satırı ve [kendinizin derlediği](terminal.md) bir terminal uygulaması
- 22 renk teması, 8 stil, 3 düzen, gündüz ve gece, 16 dilde

<img src="pictures/looks.webp" alt="Sekiz eğik şeride bölünmüş tek bir pencere; her şerit başka bir renk temasında, solda koyu, sağda açık.">

## Başlangıç

[Node](https://nodejs.org) 24 veya üstü, Git 2.40 veya üstü ve kurulmuş, oturumu açılmış bir kodlama ajanı gerekir.

```sh
npx cindertrack start --open
```

npm, CinderTrack'i indirip indiremeyeceğini bir kez sorar. Ardından tarayıcınız oturumu açılmış olarak açılır. Bir proje klasörü seçin, ne istediğinizi yazın ve Enter'a basın. Görev vermek için önce mesaj kutusundaki artıya basıp **Görev yap** seçeneğini seçin.

Uygulama siz Ctrl+C'ye basana kadar çalışır. Telefondan kullanmak için **Ayarlar**, **Cihazlar ve kişiler** bölümünü açıp **Telefon için aç** düğmesine basın.

Ya da macOS, Windows veya Linux için [masaüstü uygulamasını indirin](https://github.com/emberlinelabs/cindertrack/releases/latest).

Yeni misiniz? [Get started](guide/start.md) (İngilizce) ilk gün boyunca size yol gösterir.

### Kaynak koddan

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

Son komut uygulamayı derler ve açar. Daha sonra [nasıl güncelleneceği](details.md#update) (İngilizce) burada.

## Önce bilmeniz gerekenler

- **Ajanlar sizin yetkilerinizle çalışır.** Çit yoksa bir ajan bilgisayarınızda sizin yapabildiğiniz her şeyi yapabilir. Bu yüzden yeni sohbetler işlemden önce sorar. Neyin korunduğu, neyin korunmadığı [SECURITY.md](../SECURITY.md) dosyasında yazar.
- **Henüz yeni ve şimdiye kadar yalnızca macOS'ta ve bir iPhone'da kullanıldı.** Linux'ta yalnızca testleri çalıştırıldı. Windows'u henüz kimse denemedi.
- **Windows için masaüstü uygulaması imzalı değil**: [nasıl açılacağı](details.md#the-desktop-app) burada.

## Birlikte çalıştığı ajanlar

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH ve GitHub Copilot** denendi.

Aider, Amp, Cline, Continue, Crush, Cursor, Droid, Gemini CLI, Goose, Grok, Hermes, Kilo, Kimi Code, OMP ve Qwen Code, üreticilerinin belgelerine bakılarak eklendi; uygulama bunu siz başlatmadan önce söyler. Kendi ajanınızı da [ekleyebilirsiniz](../adapters/README.md).

## Nereden okumalı

- [Kılavuzlar](guide/README.md): bir şeyin nasıl yapıldığı, her biri kısa bir sayfa
- [Ayrıntılı olarak](details.md): nasıl çalıştığı, ne kadar hızlı olduğu, nasıl güncelleneceği ya da kaldırılacağı
- [Terminalde](terminal.md) ve [API](api.md)
- [Bir şey ters gittiğinde](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md) ve [CHANGELOG.md](../CHANGELOG.md)

CinderTrack'in sunucusu yoktur ve kullanım verisi toplamaz. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
