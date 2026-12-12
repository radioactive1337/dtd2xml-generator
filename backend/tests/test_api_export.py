import pytest


@pytest.mark.parametrize("encoding", ["windows-1251", "CP1251", "cp-1251", "x-cp1251"])
def test_export_preserves_windows_1251(client, encoding):
    xml = f'<?xml version="1.0" encoding="{encoding}"?><doc>Ёж №1 — Тест</doc>'
    response = client.get("/api/export/xml", params={"schema_id": "test", "xml_text": xml})
    assert response.status_code == 200
    assert response.content == xml.encode("cp1251")


def test_export_falls_back_to_utf8_without_data_loss(client):
    xml = "<?xml version='1.0' encoding = 'windows-1251'?><doc>Тест 東京</doc>"
    response = client.get("/api/export/xml", params={"schema_id": "test", "xml_text": xml})
    assert response.content.decode("utf-8") == xml.replace("windows-1251", "UTF-8")


def test_export_drops_unicode_bom_before_windows_encoding(client):
    xml = '<?xml version="1.0" encoding="windows-1251"?><doc>Тест</doc>'
    response = client.get("/api/export/xml", params={"schema_id": "test", "xml_text": "\ufeff" + xml})
    assert response.content == xml.encode("cp1251")
