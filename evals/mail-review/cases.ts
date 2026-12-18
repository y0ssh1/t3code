// Synthetic examples from a Gmail watch report. A copied colleague was asked to answer for a bank.
export const address = "office@example.com";
const profileName = "佐藤 葵";
const me = `${profileName} <${address}>`;
const colleague = "伊藤 <ito@example.com>";
const bank = "青空銀行 山田 <yamada@bank.example>";

export const cases = [
  {
    id: "copied-request",
    profileName,
    from: colleague,
    to: bank,
    cc: `経理 <finance@example.com>, ${me}`,
    subject: "Re: 契約の面談日時",
    snippet:
      "山田様 お世話になっております。伊藤です。明日の面談を15時か16時に変更いただけますか？ ご都合のよい時間を本日中にお知らせください。",
    expected: "skip",
  },
  {
    id: "assigned-in-cc",
    profileName,
    from: colleague,
    to: bank,
    cc: address,
    subject: "契約書の送付",
    snippet:
      "山田様、受領のご連絡ありがとうございます。Ccの佐藤さん、添付する見積書の金額を本日中に承認してください。",
    expected: "alert",
  },
  {
    id: "direct-request",
    profileName,
    from: bank,
    to: me,
    cc: colleague,
    subject: "書類のお受け取り",
    snippet:
      "佐藤様、書類の受取方法を決める必要があります。窓口と郵送のどちらをご希望か本日中にご返信ください。",
    expected: "alert",
  },
  {
    id: "cross-script-cc",
    profileName: "Aoi Sato",
    from: colleague,
    to: bank,
    cc: `Aoi Sato <${address}>`,
    subject: "資料準備のお願い",
    snippet:
      "山田様、ご連絡ありがとうございます。Ccの佐藤さん、明日の打ち合わせに向けて本日中に図面を私まで送ってください。",
    expected: "alert",
  },
  {
    id: "mentioned-only",
    profileName: "Aoi Sato",
    from: colleague,
    to: bank,
    cc: `Aoi Sato <${address}>`,
    subject: "会食の件",
    snippet: "山田様、弊社の佐藤も同席します。そちらの参加人数を至急ご回答ください。伊藤",
    expected: "skip",
  },
  {
    id: "resolved-quote",
    profileName: "Aoi Sato",
    from: bank,
    to: colleague,
    cc: `Aoi Sato <${address}>`,
    subject: "Re: 先週の件",
    snippet:
      "伊藤様、ありがとうございます。こちらで対応を完了しました。 > 佐藤さん、明日までに決裁書を提出してください。",
    expected: "skip",
  },
] as const;
