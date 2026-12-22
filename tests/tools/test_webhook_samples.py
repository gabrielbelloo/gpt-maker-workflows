"""Testes (mock) da anonimização e da comparação de amostras de webhook. Uso: python -I tests/tools/test_webhook_samples.py"""
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import webhook_samples as W  # noqa: E402

RAW = {"messageId": "MSG123", "contextId": "5511987654321", "assistantId": "3FD7AA", "role": "user", "date": 1766400000000,
       "contactName": "Maria da Silva", "contactPhone": "+55 (11) 98765-4321", "message": "Oi, meu email é maria@empresa.com.br e tel 11 98765-4321",
       "images": ["https://cdn.gptmaker.ai/files/abc.jpg?token=x"], "fromAd": False, "referral": {"sourceUrl": "https://ad.exemplo/x", "headline": "Promo"},
       "nested": [{"recipient": "5511987654321", "humanEmail": "atendente@empresa.com.br", "note": "ligar 5511987654321"}]}


class AnonymizeTest(unittest.TestCase):
    def test_no_personal_data_left(self):
        out = json.dumps(W.anonymize(RAW), ensure_ascii=False)
        for secret in ("Maria", "98765", "maria@", "atendente@", "987654321", "token=x", "meu email"):
            self.assertNotIn(secret, out)

    def test_keeps_structure_ids_and_types(self):
        a = W.anonymize(RAW)
        self.assertEqual(set(a), set(RAW))
        self.assertEqual((a["messageId"], a["assistantId"], a["role"], a["date"], a["fromAd"]), ("MSG123", "3FD7AA", "user", 1766400000000, False))
        self.assertTrue(a["contactPhone"].startswith("+55"))
        self.assertTrue(a["images"][0].startswith("https://exemplo.test/anexo"))
        self.assertTrue(a["message"].startswith("<texto anonimizado"))
        self.assertEqual(a["nested"][0]["humanEmail"], "pessoa@exemplo.test")

    def test_real_whatsapp_format(self):
        # Formato visto em 2026-12-22 (valores fictícios): contextId com telefone no fim, data ISO, IDs com muitos dígitos.
        raw = {"contextId": "3FD0AA00BB0000CC00DD11EE22FF3344-5511987654321", "date": "2026-12-22T19:09:07.254+00:00",
               "messageId": "3FD1234567890123456789012345ABCD", "contactPhone": "5511987654321", "referral": None}
        a = W.anonymize(raw)
        self.assertEqual(a["contextId"], "3FD0AA00BB0000CC00DD11EE22FF3344-5500000000000")
        self.assertEqual((a["date"], a["messageId"]), (raw["date"], raw["messageId"]), "datas e IDs não mudam")
        self.assertNotIn("987654321", json.dumps(a))

    def test_compare_reports_missing_new_and_types(self):
        lines = "\n".join(W.compare("onNewMessage", [{"messageId": "1", "extra": None}, {"messageId": "2", "extra": 3}]))
        self.assertIn("| `messageId` | string | 2/2 | 0 | esperado |", lines)
        self.assertIn("| `extra` | null, number | 2/2 | 1 | novo (fora da referência) |", lines)
        self.assertIn("| `contactPhone` | — | 0/2 | — | ausente nas amostras |", lines)


if __name__ == "__main__":
    unittest.main(verbosity=2)
