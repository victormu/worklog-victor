# Worklog

Desktop app (Windows + macOS) para registrar horas por empresa e gerar invoices em USD,
no mesmo formato da planilha "Hours & Invoices".

- **Timer** com início/parada; o tempo é salvo pelo horário de início, então sobrevive a fechar o app.
- **Esqueci de marcar:** dias úteis sem registro aparecem no Timer; clique para lançar.
  Timer ligado mais de 10h pede ajuste antes de salvar.
- **Empresas:** taxa/hora, moeda, mínimo semanal, ciclo semanal ou quinzenal, prefixo e número do invoice.
- **Invoice:** cobra `max(horas trabalhadas, mínimo)` por semana; Imprimir/PDF e exportar CSV.

**Google Sheets (opcional):** em Perfil > Google Sheets o app gera um Apps Script ([ui/apps-script.gs](ui/apps-script.gs))
para colar na sua planilha e implantar como App da Web. A planilha vira o banco (abas Hours, Clients, Profile, Meta);
dá pra editar à mão. Regra de conflito: vence a cópia mais recente inteira (app ou planilha), checada ao abrir o app
e ao clicar no status de sincronização. Cada salvamento no app envia para a planilha.

Dados locais ficam em `worklog.json` na pasta de dados do app
(Windows: `%APPDATA%\studio.victorferreira.worklog`, macOS: `~/Library/Application Support/studio.victorferreira.worklog`).
Um `.bak` da versão anterior é mantido a cada gravação.

## Desenvolvimento

```
npm install
npm run dev        # abre o app
npm run build      # gera instalador (.msi/.exe no Windows, .dmg/.app no macOS)
cargo test --manifest-path src-tauri/Cargo.toml
```

Stack: Tauri 2 (Rust) + HTML/CSS/JS sem framework em `ui/`. O vidro usa Mica/Acrylic (Windows 11)
e NSVisualEffectView (macOS) atrás de painéis com `backdrop-filter`.

## Build para Mac

O instalador macOS precisa ser gerado num Mac ou pelo GitHub Actions
(`.github/workflows/build.yml`: rode manualmente em Actions e baixe o `.dmg` em Artifacts,
ou crie uma tag `v*` para gerar um release rascunho). O app tem só assinatura ad-hoc, sem notarização:
no primeiro uso o macOS bloqueia; vá em Ajustes do Sistema > Privacidade e Segurança > "Abrir Mesmo Assim",
ou rode `xattr -cr /Applications/Worklog.app` no Terminal.

![Tema claro](docs/tema-claro.jpg)
![Tema escuro](docs/tema-escuro.jpg)

