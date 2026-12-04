import struct
import unittest
from unittest.mock import MagicMock, Mock, patch

from footer import MAX_FOOTER, decode_footer, fetch_range, inspect_remote
from local_audit import full_year


# FileMetaData: v1, a flat schema with one BIGINT, three rows, two groups.
SCHEMA = bytes.fromhex("1502192c4804726f6f7415020015042500180178001606192c36020036040000")


class FooterTests(unittest.TestCase):
    def test_decode_counts_and_schema(self):
        data = decode_footer(SCHEMA)
        self.assertEqual(data["rows"], 3)
        self.assertEqual(data["rows_by_group"], [1, 2])
        self.assertEqual(data["columns"][0]["physical"], "INT64")

    def test_remote_reads_length_word_then_exact_footer(self):
        size = 60_000
        fetch = Mock(side_effect=[struct.pack("<I", len(SCHEMA)), SCHEMA])
        entry = {"url": "not used by the mock", "bytes": size, "rows": 3}
        data = inspect_remote(entry, fetch=fetch, pace=lambda _: None)
        self.assertEqual(data["row_groups"], 2)
        self.assertEqual(fetch.call_args_list[0].args[2:], (size - 8, size - 5))
        self.assertEqual(fetch.call_args_list[1].args[2:], (size - 8 - len(SCHEMA), size - 9))

    def test_refuses_invalid_length_before_second_request(self):
        fetch = Mock(return_value=struct.pack("<I", MAX_FOOTER + 1))
        with self.assertRaisesRegex(ValueError, "invalid footer length"):
            inspect_remote({"url": "mock", "bytes": 10**6}, fetch=fetch)
        fetch.assert_called_once()

    def test_truncated_and_mismatched_metadata(self):
        with self.assertRaises(ValueError):
            decode_footer(SCHEMA[:-3])
        fetch = Mock(side_effect=[struct.pack("<I", len(SCHEMA)), SCHEMA])
        with self.assertRaisesRegex(ValueError, "manifest row counts differ"):
            inspect_remote({"url": "mock", "bytes": 1000, "rows": 4},
                           fetch=fetch, pace=lambda _: None)

    def test_range_ignored_does_not_read_response_body(self):
        response = MagicMock()
        response.status = 200
        response.__enter__.return_value = response
        opener = Mock()
        opener.open.return_value = response
        with patch("footer.urllib.request.build_opener", return_value=opener):
            with self.assertRaisesRegex(ValueError, "did not honor"):
                fetch_range("https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/test.parquet",
                            1000, 20, 30)
        response.read.assert_not_called()

    def test_network_origin_and_range_allowlist(self):
        with self.assertRaises(ValueError):
            fetch_range("https://example.net/private.parquet", 1000, 20, 30)

    def test_year_parsers_keep_axes_distinct(self):
        self.assertIn("try_strptime", full_year("road"))
        self.assertNotIn("try_strptime", full_year("manufacture", manufacture=True))


if __name__ == "__main__":
    unittest.main()
