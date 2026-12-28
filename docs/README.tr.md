<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · Türkçe · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Kodlama ajanlarınıza bir görev verin. Kanıtıyla geri alın.**

CinderTrack; Claude Code, Codex ve diğer kodlama ajanlarını kendi bilgisayarınızda çalıştırır ve tek bir uygulamada bir araya getirir: tarayıcıda, masaüstünde ve telefonunuzda. Zaten kullandığınız ajanlarla ve aboneliklerle çalışır. Ücretsiz ve açık kaynaklıdır, hesap istemez.

> [!IMPORTANT]
> ### Bu uygulamanın tamamı vibe coding ile yazıldı
> Kodu yapay zekâ ajanları yazdı, ne yapacaklarını bir insan söyledi. Pürüzler olacaktır. Bir şey bozulursa, tuhaf görünürse veya eksikse, ne kadar küçük olursa olsun **[çekinmeden issue açın](https://github.com/emberlinelabs/cindertrack/issues)**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="Bilgisayarda ve telefonda CinderTrack. Bilgisayarda bir görev hazır: 3 test geçti, hata bulunmadı, çalışan uygulamada denenmedi ve commit edip push'layan bir düğme var. Telefonda bir ajan üç resimden hangisini kullanacağını soruyor.">
</picture>

[**İki dakikada başlayın**](#başlangıç) · [Kılavuzlar](guide/README.md) · [Önce bilmeniz gerekenler](#önce-bilmeniz-gerekenler)

## Burada farklı olan ne

### "Bitti" demek kanıt ister

Bir ajan bittiğini söyleyip geçemez. Testleriniz veya bir ölçüm gibi bir komut gösterir ve **CinderTrack o komutu kendisi çalıştırır**. Neyin geçtiğini, kimin incelediğini ve neyi kimsenin kontrol etmediğini görürsünüz. Sonrasında bir dosya değişirse kanıt geçerliliğini yitirir ve ajan işe geri döner.

### Bir akşamlık iş tek basışla alınır

Birkaç ajanı aynı anda, her birini kendi klasöründe çalıştırın. Hazır olduklarında tek basış hepsini sırayla `main` dalına alır; her biri öncekinin üzerinde test edilir. Başarısız olan yalnızca kendini durdurur. Bunun için ancak bir çakışma veya başarısız bir test varsa ajan çağrılır, yoksa hiç token harcanmaz.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Tüm projelerin tüm görevleri. Üçü hazır ve bir düğme üçünü de alıyor: sırayla, her biri öncekinin üzerinde test edilerek.">
</picture>

### Yüz soru yerine bir çit

"Evet"e basmaktan yoruldunuz mu? Ajanı **Çit içinde** çalıştırın. macOS ve Linux'ta sisteminizin kendisi yalnızca kendi klasörüne yazmasına izin verir ve anahtarlarınızı ondan uzak tutar, bu yüzden sormasına gerek kalmaz. Ağ açık kalır.

### Aboneliğiniz için bir üst sınır

Bir göreve haftalık kotanızdan bir pay verin, örneğin %5. Pay bitince ajan durur ve size sorar, haftanın geri kalanı yine sizindir. Şimdilik bu Claude ile çalışır.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Solda bir ajanın kendi başına neler yapabileceği seçiliyor, Çit içinde ayarlı. Sağda haftanın %5'i olan sınırını doldurmuş ve daha fazlasını kullanıp kullanamayacağını soran bir görev.">
</picture>

### Uygulamayı kapatın, ajanlar devam eder

Her sohbetin kendi süreci vardır. Pencereyi kapatın, CinderTrack'i güncelleyin veya bırakın çöksün: ajan turunu bitirir ve döndüğünüzde yaptığı her şey oradadır.

### Telefonunuz yeter

Olanı biteni okuyun, bir soruyu yanıtlayın, bir resim seçin, bir komuta izin verin, bir görevi alın. Telefon bilgisayarınıza [Tailscale](https://tailscale.com) ile, yani size ait özel bir ağ üzerinden ulaşır; arada bize ait bir sunucu yoktur. Hiçbir şey kurmak istemiyorsanız evde aynı Wi-Fi ağı da yeter.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Üç telefon: karar bekleyenlerin en üstte olduğu sohbet listesi, kanıtı ve onu alan düğmesiyle bir görev ve aralarından seçilecek resimlerle bir soru.">
</picture>

### Üstelik istediğiniz gibi görünür

15 renk teması, 8 stil, 3 yerleşim, açık ve koyu görünüm, 16 dil.

<img src="pictures/looks.webp" alt="Sekiz eğik şeride bölünmüş tek bir pencere; her şerit başka bir renk temasında, solda koyu, sağda açık.">

Bekleyeceğiniz her şey de var: sohbetin yanında değişiklikler, commit'ler ve pull request'ler, işi başka üreticilerin ajanlarına devreden ajanlar, zamanlamalar, SSH üzerinden diğer bilgisayarlarınız, terminal için tam bir uygulama ve bir API. Bir ajan size uygulamanın içinde tablo, grafik veya küçük bir sayfa bile hazırlayabilir.

## Başlangıç

[Node](https://nodejs.org) 24 veya üstü, Git 2.40 veya üstü ve kurulmuş, oturumu açılmış bir kodlama ajanı gerekir.

```sh
npx cindertrack start --open
```

npm, CinderTrack'i indirip indiremeyeceğini bir kez sorar. Ardından tarayıcınız oturumu açılmış olarak açılır. Bir proje klasörü seçin, ne istediğinizi yazın ve Enter'a basın. Görev vermek için önce mesaj kutusundaki artıya basıp **Görev yap** seçeneğini seçin.

Uygulama siz Ctrl+C'ye basana kadar çalışır. Telefondan kullanmak için **Ayarlar**, **Cihazlar ve kişiler** bölümünü açıp **Telefon için aç** düğmesine basın.

Yeni misiniz? [Get started](guide/start.md) (İngilizce) ilk gün boyunca size yol gösterir.

## Önce bilmeniz gerekenler

- **Ajanlar sizin yetkilerinizle çalışır.** Çit yoksa bir ajan bilgisayarınızda sizin yapabildiğiniz her şeyi yapabilir. Bu yüzden yeni sohbetler işlemden önce sorar. Neyin korunduğu, neyin korunmadığı [SECURITY.md](../SECURITY.md) dosyasında yazar.
- **Henüz yeni ve şimdiye kadar yalnızca macOS'ta kullanıldı.** Linux'ta yalnızca testleri çalıştırıldı. Windows'u veya gerçek bir iPhone'u henüz kimse denemedi, yalnızca o boyuttaki tarayıcılara bakıldı.
- **Masaüstü uygulaması imzalı değil** ve henüz indirilecek bir dosya yok: [kendiniz derleyin](../CONTRIBUTING.md#build-it).

## Birlikte çalıştığı ajanlar

**Claude Code, Codex, Pi, OpenCode, Antigravity ve DSH** denendi. Cursor, Gemini CLI, GitHub Copilot, Goose, Amp, Aider ve başkaları üreticilerinin belgelerine göre eklendi; uygulama birini başlatmadan önce bunu size söyler. Kendi ajanınızı da [ekleyebilirsiniz](../adapters/README.md), çoğu zaman tek bir dosya yeter.

## Nereden okumalı

Bu sayfalar İngilizcedir.

| İstediğiniz | Okuyun |
|---|---|
| Bir şeyin nasıl yapıldığını öğrenmek | [Kılavuzlar](guide/README.md), her iş için kısa bir sayfa |
| Tam olarak nasıl çalıştığını, ne kadar hızlı olduğunu, nasıl güncellenip kaldırıldığını bilmek | [Ayrıntılarıyla CinderTrack](details.md) |
| Neyin korunduğunu ve bilgisayarınızdan neyin çıktığını bilmek | [SECURITY.md](../SECURITY.md) |
| Terminalde veya bir betikten kullanmak | [Terminalde](terminal.md), [API](api.md) |
| Hata bildirmek | [Bir şey ters gittiğinde](guide/troubles.md) |
| Kodu değiştirmek | [CONTRIBUTING.md](../CONTRIBUTING.md), [CHANGELOG.md](../CHANGELOG.md) |

CinderTrack'in sunucusu yoktur ve kullanım verisi toplamaz. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
